import re

from .models import Quantity

G_PER_OZ = 28.349523125
ML_PER_FLOZ = 29.5735295625

# factor converts to the base unit of the kind: oz for weight, fl oz for volume, ct for count
UNITS: dict[str, tuple[str, float]] = {
    "oz": ("weight", 1.0),
    "ounce": ("weight", 1.0),
    "ounces": ("weight", 1.0),
    "lb": ("weight", 16.0),
    "lbs": ("weight", 16.0),
    "pound": ("weight", 16.0),
    "pounds": ("weight", 16.0),
    "g": ("weight", 1 / G_PER_OZ),
    "gr": ("weight", 1 / G_PER_OZ),
    "gram": ("weight", 1 / G_PER_OZ),
    "grams": ("weight", 1 / G_PER_OZ),
    "kg": ("weight", 1000 / G_PER_OZ),
    "floz": ("volume", 1.0),
    "fl oz": ("volume", 1.0),
    "fl. oz": ("volume", 1.0),
    "fluid ounce": ("volume", 1.0),
    "fluid ounces": ("volume", 1.0),
    "ml": ("volume", 1 / ML_PER_FLOZ),
    "cl": ("volume", 10 / ML_PER_FLOZ),
    "l": ("volume", 1000 / ML_PER_FLOZ),
    "liter": ("volume", 1000 / ML_PER_FLOZ),
    "liters": ("volume", 1000 / ML_PER_FLOZ),
    "litre": ("volume", 1000 / ML_PER_FLOZ),
    "qt": ("volume", 32.0),
    "quart": ("volume", 32.0),
    "pt": ("volume", 16.0),
    "pint": ("volume", 16.0),
    "gal": ("volume", 128.0),
    "gallon": ("volume", 128.0),
    "ct": ("count", 1.0),
    "count": ("count", 1.0),
    "pk": ("count", 1.0),
    "pack": ("count", 1.0),
    "ea": ("count", 1.0),
    "each": ("count", 1.0),
    "pcs": ("count", 1.0),
}

BASE = {"weight": "oz", "volume": "fl oz", "count": "ct"}

_unit_alt = "|".join(sorted((re.escape(u) for u in UNITS), key=len, reverse=True))
_NUM = r"(\d+(?:[.,]\d+)?)"
_MULTI = re.compile(rf"{_NUM}\s*(?:x|×|\*)\s*{_NUM}\s*({_unit_alt})\b", re.I)
_SINGLE = re.compile(rf"{_NUM}\s*({_unit_alt})(?![a-z])", re.I)
_PACK_PREFIX = re.compile(r"(\d+)\s*(?:-|\s)?(?:pk|pack|ct|count)\b[^\d]{0,12}?" + rf"{_NUM}\s*({_unit_alt})\b", re.I)


def _num(s: str) -> float:
    return float(s.replace(",", "."))


def _unit(u: str) -> tuple[str, float]:
    key = re.sub(r"\s+", " ", u.lower().strip())
    return UNITS.get(key) or UNITS[key.replace(" ", "").replace(".", "")]


def parse_quantity(text: str | None) -> Quantity | None:
    """Best-effort parse of package size strings like '24 oz', '2 x 18 oz', '12 pk 12 fl oz'."""
    if not text:
        return None
    t = text.replace("fl. oz", "fl oz").replace("FL. OZ", "fl oz")

    m = _MULTI.search(t)
    if m:
        count, each, unit = _num(m.group(1)), _num(m.group(2)), m.group(3)
        kind, f = _unit(unit)
        if kind != "count":
            return Quantity(value=round(count * each * f, 4), unit=BASE[kind], kind=kind, text=text.strip())

    m = _PACK_PREFIX.search(t)
    if m:
        count, each, unit = _num(m.group(1)), _num(m.group(2)), m.group(3)
        kind, f = _unit(unit)
        if kind != "count":
            return Quantity(value=round(count * each * f, 4), unit=BASE[kind], kind=kind, text=text.strip())

    # prefer weight/volume over a stray count ("12 ct, 1.5 oz" bars are still sold by weight)
    found = [(_num(m.group(1)), *_unit(m.group(2))) for m in _SINGLE.finditer(t)]
    for want in ("weight", "volume", "count"):
        for value, kind, f in found:
            if kind == want and value > 0:
                return Quantity(value=round(value * f, 4), unit=BASE[kind], kind=kind, text=text.strip())
    return None


def unit_price(price: float | None, qty: Quantity | None) -> float | None:
    if price is None or qty is None or qty.value <= 0:
        return None
    return round(price / qty.value, 5)


def expand_upc_e(e: str) -> str:
    ns, d, check = e[0], e[1:7], e[7]
    last = d[5]
    if last in "012":
        body = d[0:2] + last + "0000" + d[2:5]
    elif last == "3":
        body = d[0:3] + "00000" + d[3:5]
    elif last == "4":
        body = d[0:4] + "00000" + d[4]
    else:
        body = d[0:5] + "0000" + last
    return ns + body + check


def normalize_upc(code: str) -> str:
    digits = re.sub(r"\D", "", code)
    # 8-digit codes starting 0/1 are UPC-E (EAN-8 starting 0/1 is effectively unused in the US)
    if len(digits) == 8 and digits[0] in "01":
        digits = expand_upc_e(digits)
    # UPC-A is EAN-13 with a leading zero; store everything as 13 digits
    if len(digits) == 12:
        digits = "0" + digits
    return digits


def upc_check_ok(code: str) -> bool:
    d = re.sub(r"\D", "", code)
    if len(d) not in (8, 12, 13, 14):
        return False
    body, check = d[:-1], int(d[-1])
    total = sum(int(c) * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(body)))
    return (10 - total % 10) % 10 == check
