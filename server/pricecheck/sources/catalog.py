"""Barcode -> product identity, from Open Food Facts with UPCitemdb as fallback."""

import re
from collections import Counter
from datetime import datetime, timedelta, timezone

import httpx

from .. import db
from ..config import settings
from ..models import Offer, Product
from ..units import parse_quantity, unit_price

OFF_PRODUCT = "https://world.openfoodfacts.org/api/v2/product/{upc}.json"
OFF_SEARCH = "https://search.openfoodfacts.org/search"
UPCDB = "https://api.upcitemdb.com/prod/trial/lookup"

REFERENCE_MAX_AGE_DAYS = 365
OFF_FIELDS = "code,product_name,product_name_en,brands,quantity,image_front_url,image_url"


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=12, headers={"User-Agent": settings.user_agent}, follow_redirects=True)


def _clean_brand(b) -> str | None:
    if isinstance(b, list):
        b = b[0] if b else None
    if not b:
        return None
    b = b.split(",")[0].strip()
    if ":" in b:
        # OFF tags are slugs like "xx:kellogg-s"
        b = re.sub(r"-s\b", "'s", b.split(":", 1)[-1]).replace("-", " ")
    return " ".join(w[:1].upper() + w[1:] for w in b.split()) or None


def _brand_key(b: str) -> str:
    # collapses spelling variants like Kellogs / Kellogg's / KELLOGGS
    return re.sub(r"(.)\1+", r"\1", re.sub(r"[^a-z]", "", b.lower()))


async def _off(upc: str) -> Product | None:
    async with _client() as c:
        r = await c.get(OFF_PRODUCT.format(upc=upc), params={"fields": OFF_FIELDS})
    if r.status_code != 200:
        return None
    d = r.json()
    if d.get("status") != 1:
        return None
    p = d["product"]
    name = p.get("product_name_en") or p.get("product_name")
    if not name:
        return None
    size = p.get("quantity") or None
    return Product(
        upc=upc,
        name=name.strip(),
        brand=_clean_brand(p.get("brands")),
        size_text=size,
        quantity=parse_quantity(size),
        image_url=p.get("image_front_url") or p.get("image_url"),
        sources=["openfoodfacts"],
    )


async def _upcdb_raw(upc: str) -> dict | None:
    cached = db.kv_get(f"upcdb:{upc}")
    if cached is not None:
        return cached or None
    async with _client() as c:
        r = await c.get(UPCDB, params={"upc": upc})
    if r.status_code == 429:
        return None  # daily trial quota spent; don't cache the miss
    data = r.json() if r.status_code == 200 else {}
    item = (data.get("items") or [None])[0] or {}
    db.kv_put(f"upcdb:{upc}", item, timedelta(days=3))
    return item or None


async def _upcdb(upc: str) -> Product | None:
    item = await _upcdb_raw(upc)
    if not item or not item.get("title"):
        return None
    size = item.get("size") or None
    qty = parse_quantity(size) or parse_quantity(item.get("title"))
    return Product(
        upc=upc,
        name=item["title"].strip(),
        brand=None if (item.get("brand") or "").lower() == "generic" else item.get("brand"),
        size_text=size or (qty.text if qty else None),
        quantity=qty,
        image_url=next(iter(item.get("images") or []), None),
        sources=["upcitemdb"],
    )


def _merge(a: Product | None, b: Product | None) -> Product | None:
    if not a:
        return b
    if not b:
        return a
    return a.model_copy(
        update={
            "brand": a.brand or b.brand,
            "size_text": a.size_text or b.size_text,
            "quantity": a.quantity or b.quantity,
            "image_url": a.image_url or b.image_url,
            "sources": a.sources + b.sources,
        }
    )


async def lookup(upc: str) -> Product | None:
    cached = db.get_product(upc)
    if cached:
        return cached
    p = await _off(upc)
    # OFF often lacks US sizes; size is what makes unit pricing work, so fill it in
    if not p or not p.quantity or not p.image_url:
        p = _merge(p, await _upcdb(upc))
    if p:
        db.put_product(p)
    return p


async def search(q: str, limit: int = 20) -> list[Product]:
    async with _client() as c:
        r = await c.get(
            OFF_SEARCH, params={"q": q, "page_size": 60, "sort_by": "-popularity_key", "fields": OFF_FIELDS}
        )
    if r.status_code != 200:
        return []
    out = []
    for h in r.json().get("hits", []):
        code = h.get("code") or ""
        name = h.get("product_name_en") or h.get("product_name")
        # 12-digit UPC-A (stored with a leading 0) is the US/Canada system; drops Lidl/Tesco/Aldi EU boxes
        if not name or not (len(code) == 12 or (len(code) == 13 and code.startswith("0"))):
            continue
        size = h.get("quantity") or None
        out.append(
            Product(
                upc=code,
                name=name,
                brand=_clean_brand(h.get("brands")),
                size_text=size,
                quantity=parse_quantity(size),
                image_url=h.get("image_front_url") or h.get("image_url"),
                sources=["openfoodfacts"],
            )
        )
    _fill_brands(out)
    seen, unique = set(), []
    for p in out:
        k = (_brand_key(p.brand or ""), p.name.lower(), (p.size_text or "").lower().replace(" ", ""))
        if k not in seen:
            seen.add(k)
            unique.append(p)
    # stable sort keeps popularity order within each tier
    unique.sort(key=lambda p: (_size_tier(p), p.image_url is None))
    return unique[:limit]


def _company_prefix(upc: str) -> str:
    return upc.zfill(13)[1:7]


def _fill_brands(items: list[Product]) -> None:
    """Products from one GS1 company prefix share a maker, so borrow the majority brand for blank or misspelled ones."""
    groups: dict[str, Counter] = {}
    for p in items:
        if p.brand:
            groups.setdefault(_company_prefix(p.upc), Counter())[p.brand] += 1
    for p in items:
        votes = groups.get(_company_prefix(p.upc))
        if not votes:
            continue
        best = votes.most_common(1)[0][0]
        if not p.brand or _brand_key(p.brand) == _brand_key(best):
            p.brand = best


def _size_tier(p: Product) -> int:
    if p.quantity is None:
        return 2
    # OFF often records the serving (30 g) instead of the package
    if p.quantity.kind == "weight" and p.quantity.value < 1.5:
        return 1
    return 0


async def reference_offers(product: Product) -> list[Offer]:
    """UPCitemdb's merchant snapshots: useful hints, but dated, so flagged as 'reference'."""
    item = await _upcdb_raw(product.upc)
    out = []
    cutoff = db.now() - timedelta(days=REFERENCE_MAX_AGE_DAYS)
    for o in (item or {}).get("offers") or []:
        price = o.get("price")
        ts = o.get("updated_t")
        if not price or not ts:
            continue
        observed = datetime.fromtimestamp(ts, timezone.utc)
        if observed < cutoff:
            continue
        out.append(
            Offer(
                retailer=o.get("merchant") or "Unknown",
                price=float(price),
                quantity=product.quantity,
                unit_price=unit_price(float(price), product.quantity),
                url=o.get("link"),
                in_stock=None if not o.get("availability") else o["availability"].lower().startswith("in"),
                observed_at=observed,
                kind="reference",
            )
        )
    return flag_bundles(out)


def flag_bundles(offers: list[Offer]) -> list[Offer]:
    """Marketplace listings often sell a case under the single-item UPC; flag prices far above the rest."""
    prices = sorted(o.price for o in offers)
    if len(prices) < 2:
        return offers
    median = prices[len(prices) // 2] if len(prices) % 2 else (prices[len(prices) // 2 - 1] + prices[len(prices) // 2]) / 2
    for o in offers:
        if o.price > 2.5 * median:
            o.note = "Likely a multi-pack"
            o.unit_price = None
    return offers
