from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class Quantity(BaseModel):
    value: float
    unit: str  # base unit: "oz", "fl oz" or "ct"
    kind: Literal["weight", "volume", "count"]
    text: str


class Product(BaseModel):
    upc: str
    name: str
    brand: str | None = None
    size_text: str | None = None
    quantity: Quantity | None = None
    image_url: str | None = None
    sources: list[str] = []


class Offer(BaseModel):
    retailer: str
    store: str | None = None
    price: float
    regular_price: float | None = None
    quantity: Quantity | None = None
    unit_price: float | None = None
    url: str | None = None
    in_stock: bool | None = None
    observed_at: datetime
    # live: fetched now from the retailer; reference: third-party snapshot; manual: entered by you
    kind: Literal["live", "reference", "manual"]
    match: Literal["upc", "name"] = "upc"
    note: str | None = None


class SourceResult(BaseModel):
    source: str
    offers: list[Offer] = []
    error: str | None = None


class SourceInfo(BaseModel):
    id: str
    label: str
    enabled: bool
    reason: str | None = None


class ManualPriceIn(BaseModel):
    upc: str
    retailer: str
    store: str | None = None
    price: float
    size_text: str | None = None
    note: str | None = None

