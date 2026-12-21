"""Kroger public API (developer.kroger.com). Covers Kroger, Fred Meyer, QFC, Ralphs, Smith's, etc."""

import base64
from datetime import timedelta

import httpx

from .. import db
from ..config import settings
from ..models import Offer, Product
from ..units import parse_quantity, unit_price

BASE = "https://api.kroger.com/v1"


def enabled() -> tuple[bool, str | None]:
    if settings.kroger_id and settings.kroger_secret:
        return True, None
    return False, "Needs a free Kroger developer key on the server"


async def _token(c: httpx.AsyncClient) -> str:
    cached = db.kv_get("kroger:token")
    if cached:
        return cached["t"]
    basic = base64.b64encode(f"{settings.kroger_id}:{settings.kroger_secret}".encode()).decode()
    r = await c.post(
        f"{BASE}/connect/oauth2/token",
        headers={"Authorization": f"Basic {basic}"},
        data={"grant_type": "client_credentials", "scope": "product.compact"},
    )
    r.raise_for_status()
    d = r.json()
    db.kv_put("kroger:token", {"t": d["access_token"]}, timedelta(seconds=max(60, d.get("expires_in", 1800) - 60)))
    return d["access_token"]


def kroger_product_id(upc13: str) -> str:
    # Kroger ids are the UPC without its check digit, left-padded to 13
    return upc13[:-1].zfill(13)


async def nearest_store(c: httpx.AsyncClient, zip_code: str) -> dict | None:
    key = f"kroger:store:{zip_code}"
    cached = db.kv_get(key)
    if cached:
        return cached
    tok = await _token(c)
    r = await c.get(
        f"{BASE}/locations",
        params={"filter.zipCode.near": zip_code, "filter.limit": 1},
        headers={"Authorization": f"Bearer {tok}"},
    )
    r.raise_for_status()
    locs = r.json().get("data") or []
    if not locs:
        return None
    loc = {"id": locs[0]["locationId"], "name": locs[0].get("name") or locs[0].get("chain", "Kroger")}
    db.kv_put(key, loc, timedelta(days=7))
    return loc


async def offers(product: Product, zip_code: str | None) -> list[Offer]:
    if not zip_code:
        raise ValueError("Set your ZIP in settings so Kroger can pick a store")
    async with httpx.AsyncClient(timeout=12, headers={"User-Agent": settings.user_agent}) as c:
        store = await nearest_store(c, zip_code)
        if not store:
            return []
        tok = await _token(c)
        r = await c.get(
            f"{BASE}/products",
            params={"filter.productId": kroger_product_id(product.upc), "filter.locationId": store["id"]},
            headers={"Authorization": f"Bearer {tok}"},
        )
        r.raise_for_status()
    out = []
    for p in r.json().get("data") or []:
        for item in p.get("items") or []:
            price = item.get("price") or {}
            regular, promo = price.get("regular"), price.get("promo")
            current = promo if promo and promo > 0 else regular
            if not current:
                continue
            qty = parse_quantity(item.get("size")) or product.quantity
            out.append(
                Offer(
                    retailer="Kroger" if "kroger" in store["name"].lower() else store["name"].split(" - ")[0],
                    store=store["name"],
                    price=current,
                    regular_price=regular if current != regular else None,
                    quantity=qty,
                    unit_price=unit_price(current, qty),
                    url=f"https://www.kroger.com/p/{p.get('productId')}" if p.get("productId") else None,
                    in_stock=(item.get("inventory") or {}).get("stockLevel") not in (None, "TEMPORARILY_OUT_OF_STOCK"),
                    observed_at=db.now(),
                    kind="live",
                )
            )
    return out
