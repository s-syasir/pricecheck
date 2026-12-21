import pytest

from pricecheck.main import canonical_retailer
from pricecheck.sources.kroger import kroger_product_id
from pricecheck.units import normalize_upc, parse_quantity, unit_price, upc_check_ok


@pytest.mark.parametrize(
    "text,value,unit",
    [
        ("24 oz", 24, "oz"),
        ("24 OZ (1 LB 8 OZ) 680g", 24, "oz"),
        ("1.5 lb", 24, "oz"),
        ("680 g", 23.9861, "oz"),
        ("2 x 18 oz", 36, "oz"),
        ("2×18 oz", 36, "oz"),
        ("12 pk 12 fl oz", 144, "fl oz"),
        ("12 x 12 fl. oz", 144, "fl oz"),
        ("1 gal", 128, "fl oz"),
        ("64 fl oz", 64, "fl oz"),
        ("2 L", 67.628, "fl oz"),
        ("12 ct", 12, "ct"),
        ("Family Size, 24 oz box", 24, "oz"),
        ("Kellogg's Frosted Flakes Breakfast Cereal, 13.5 oz", 13.5, "oz"),
    ],
)
def test_parse_quantity(text, value, unit):
    q = parse_quantity(text)
    assert q is not None
    assert q.unit == unit
    assert q.value == pytest.approx(value, rel=1e-3)


@pytest.mark.parametrize("text", [None, "", "Family Size", "Breakfast cereal"])
def test_parse_quantity_none(text):
    assert parse_quantity(text) is None


def test_unit_price_costco_vs_walmart():
    walmart = unit_price(5.0, parse_quantity("32 oz"))
    costco = unit_price(10.0, parse_quantity("128 oz"))
    assert costco < walmart


def test_upc():
    assert normalize_upc("038000596742") == "0038000596742"
    assert upc_check_ok("0038000596742")
    assert upc_check_ok("038000596742")
    assert not upc_check_ok("038000596743")
    assert kroger_product_id("0038000596742") == "0003800059674"


@pytest.mark.parametrize(
    "raw,label",
    [("Wal-Mart.com", "Walmart"), ("Target", "Target"), ("Amazon.com", "Amazon"), ("Fred Meyer - Burien", "Fred Meyer"), ("Jet.com", "Jet")],
)
def test_canonical_retailer(raw, label):
    assert canonical_retailer(raw) == label


def test_flag_bundles():
    from datetime import datetime, timezone

    from pricecheck.models import Offer
    from pricecheck.sources.catalog import flag_bundles

    mk = lambda p: Offer(retailer="x", price=p, unit_price=p / 18, observed_at=datetime.now(timezone.utc), kind="reference")
    out = flag_bundles([mk(5.79), mk(4.99), mk(56.70)])
    assert [o.note for o in out] == [None, None, "Likely a multi-pack"]
    assert out[2].unit_price is None


@pytest.mark.parametrize(
    "upce,upca",
    [("04252614", "042100005264"), ("01234505", "012000003455"), ("01200304", "012000000034"), ("01234133", "012300000413")],
)
def test_upc_e(upce, upca):
    from pricecheck.units import expand_upc_e

    assert expand_upc_e(upce) == upca
    assert upc_check_ok(upca)
    assert normalize_upc(upce) == "0" + upca
