import re

from fastapi import Depends, FastAPI, Header, HTTPException

from . import db
from .config import settings
from .models import ManualPriceIn, Product, SourceInfo, SourceResult
from .sources import catalog, kroger
from .units import normalize_upc, upc_check_ok

app = FastAPI(title="PriceCheck", version="0.1.0")

RETAILER_ALIASES = {
    r"wal-?mart": "Walmart",
    r"^target": "Target",
    r"amazon": "Amazon",
    r"costco": "Costco",
    r"sam'?s ?club": "Sam's Club",
    r"kroger": "Kroger",
    r"fred ?meyer": "Fred Meyer",
    r"safeway": "Safeway",
    r"albertsons": "Albertsons",
    r"\bqfc\b": "QFC",
    r"ebay": "eBay",
    r"instacart": "Instacart",
}


def canonical_retailer(name: str) -> str:
    for pat, label in RETAILER_ALIASES.items():
        if re.search(pat, name, re.I):
            return label
    return re.sub(r"\.com$", "", name.strip(), flags=re.I)


def auth(x_pricecheck_token: str | None = Header(default=None)) -> None:
    if settings.token and x_pricecheck_token != settings.token:
        raise HTTPException(401, "bad token")


def _upc(code: str) -> str:
    upc = normalize_upc(code)
    if not upc_check_ok(upc):
        raise HTTPException(422, f"'{code}' is not a valid UPC/EAN")
    return upc


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.get("/sources", dependencies=[Depends(auth)])
def sources() -> list[SourceInfo]:
    k_on, k_why = kroger.enabled()
    return [
        SourceInfo(id="kroger", label="Kroger family", enabled=k_on, reason=k_why),
        SourceInfo(id="reference", label="Web snapshots", enabled=True),
        SourceInfo(id="manual", label="Your prices", enabled=True),
        SourceInfo(
            id="walmart", label="Walmart", enabled=False, reason="Needs a Walmart.io affiliate key (not set up yet)"
        ),
        SourceInfo(id="target", label="Target", enabled=False, reason="No official API; not set up"),
    ]


@app.get("/product/{code}", dependencies=[Depends(auth)])
async def product(code: str) -> Product:
    p = await catalog.lookup(_upc(code))
    if not p:
        raise HTTPException(404, "Product not found in any catalog")
    return p


@app.get("/search", dependencies=[Depends(auth)])
async def search(q: str) -> list[Product]:
    return await catalog.search(q)


@app.get("/offers/{source}/{code}", dependencies=[Depends(auth)])
async def offers(source: str, code: str, zip: str | None = None) -> SourceResult:
    upc = _upc(code)
    p = await catalog.lookup(upc)
    if not p:
        raise HTTPException(404, "Unknown product")
    try:
        if source == "kroger":
            if not kroger.enabled()[0]:
                return SourceResult(source=source, error=kroger.enabled()[1])
            found = await kroger.offers(p, zip)
        elif source == "reference":
            found = await catalog.reference_offers(p)
        elif source == "manual":
            found = db.manual_offers(upc, p.size_text)
        else:
            raise HTTPException(404, f"Unknown source '{source}'")
    except HTTPException:
        raise
    except Exception as e:  # one flaky retailer must not sink the whole comparison
        return SourceResult(source=source, error=str(e) or type(e).__name__)
    for o in found:
        o.retailer = canonical_retailer(o.retailer)
    return SourceResult(source=source, offers=found)


@app.post("/manual", dependencies=[Depends(auth)])
def add_manual(m: ManualPriceIn) -> dict:
    m.upc = _upc(m.upc)
    if m.price <= 0:
        raise HTTPException(422, "Price must be positive")
    db.add_manual(m)
    return {"ok": True}

