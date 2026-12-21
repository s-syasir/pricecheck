#!/usr/bin/env python3
"""Checks that every price source and catalog PriceCheck calls still answers with the fields the app reads.

Usage:
  python3 scripts/source_probe.py            keyless sources (catalogs, Target, Whole Foods, weekly ads, Open Prices)
  python3 scripts/source_probe.py --kroger   also Kroger; needs KROGER_ID and KROGER_SECRET in the environment
  python3 scripts/source_probe.py --amazon   also Amazon via Canopy; needs CANOPY_KEY and spends 1 of its monthly lookups

PROBE_ZIP picks the area (default 98101, downtown Seattle). Exit code 1 means a source the app depends on
stopped answering or moved a field. WARN is something with a fallback in the app, or a quota, worth a look if it persists.
"""
import base64
import json
import os
import random
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

ZIP = os.environ.get("PROBE_ZIP", "98101")
# Kellogg's Frosted Flakes 12 oz: sold everywhere, and the app's own test product
UPC = "0041192100437"
UPC12 = UPC[1:]
TERM = "frosted flakes"
BROWSER = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"
APP_UA = "PriceCheck/0.2 (personal app)"
TARGET_KEY = "9f36aeafbe60771e321a7cc95a78140772ab3e96"

results = []  # (level, check, detail)
# Target answers 435 to bots; 429 is rate limiting
BLOCKED = {429, 435}


def fetch(url, ua=BROWSER, headers=None, data=None, timeout=25):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": ua, "Accept": "application/json, */*", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read() if e.fp else b""
    except Exception as e:
        return 0, str(e).encode()


def fetch_json(url, **kw):
    status, body = fetch(url, **kw)
    try:
        return status, json.loads(body)
    except ValueError:
        return status, None


def values(obj, path):
    """Values at a dotted path; `[]` fans out over a list."""
    cur = [obj]
    for part in re.findall(r"[^.\[\]]+|\[\]", path):
        nxt = []
        for o in cur:
            if part == "[]":
                if isinstance(o, list):
                    nxt.extend(o)
            elif isinstance(o, dict) and part in o:
                nxt.append(o[part])
        cur = nxt
    return [v for v in cur if v not in (None, "", [], {})]


def record(level, check, detail=""):
    results.append((level, check, detail))


def expect(name, status, data, required, level="FAIL", url=""):
    """Record OK when every path has a value, else `level` naming what's gone."""
    # bot protection on datacenter IPs (GitHub's runners), not a changed API; phones on home or mobile data get through
    if status in BLOCKED:
        record("WARN", name, f"HTTP {status}: blocked from this network; rerun from a home connection to be sure")
        return False
    if data is None:
        record(level, name, f"HTTP {status}, no JSON {url}".strip())
        return False
    missing = [p for p in required if not values(data, p)]
    if missing:
        record(level, name, f"HTTP {status}, missing: {', '.join(missing)}")
        return False
    record("OK", name)
    return True


def catalogs():
    s, d = fetch_json(f"https://world.openfoodfacts.org/api/v2/product/{UPC}.json?fields=code,product_name,brands,quantity,image_front_url", ua=APP_UA)
    if d is not None and d.get("status") != 1:
        record("FAIL", "Open Food Facts lookup", f"status {d.get('status')} for {UPC}")
    else:
        expect("Open Food Facts lookup", s, d, ["product.product_name", "product.quantity"])

    q = urllib.parse.urlencode({"q": TERM, "page_size": 20, "sort_by": "-popularity_key", "fields": "code,product_name,brands,quantity"})
    s, d = fetch_json(f"https://search.openfoodfacts.org/search?{q}", ua=APP_UA, timeout=10)
    new_ok = expect("Open Food Facts search (new)", s, d, ["hits.[].code", "hits.[].product_name"], level="WARN")
    q = urllib.parse.urlencode({"search_terms": TERM, "json": 1, "page_size": 20, "fields": "code,product_name,brands,quantity"})
    s, d = fetch_json(f"https://world.openfoodfacts.org/cgi/search.pl?{q}", ua=APP_UA)
    # the app only needs one of the two searches
    expect("Open Food Facts search (site)", s, d, ["products.[].code", "products.[].product_name"], level="WARN" if new_ok else "FAIL")

    for host in ("openproductsfacts", "openbeautyfacts", "openpetfoodfacts"):
        s, d = fetch_json(f"https://world.{host}.org/api/v2/product/{UPC}.json?fields=code", ua=APP_UA)
        # an unknown product is a normal answer; only an unreachable catalog matters
        expect(f"{host} reachable", s, d, ["status_verbose"], level="WARN")

    s, d = fetch_json(f"https://api.upcitemdb.com/prod/trial/lookup?upc={UPC12}", ua=APP_UA)
    if s == 429:
        record("WARN", "UPCitemdb lookup", "daily quota spent (429)")
    else:
        expect("UPCitemdb lookup", s, d, ["items.[].title"], level="WARN")
        if d and values(d, "items.[].title") and not values(d, "items.[].offers.[].price"):
            record("WARN", "UPCitemdb snapshots", "item found but no offers; web snapshots may have dried up")


def target():
    def redsky(path, params):
        q = urllib.parse.urlencode({"key": TARGET_KEY, "channel": "WEB", "visitor_id": "".join(random.choices("0123456789ABCDEF", k=32)), **params})
        return fetch_json(f"https://redsky.target.com/redsky_aggregations/v1/web/{path}?{q}")

    s, d = redsky("nearby_stores_v1", {"limit": 1, "within": 30, "place": ZIP})
    if s in (401, 403):
        record("FAIL", "Target key", f"HTTP {s}: the bundled key was rotated; the app re-reads it from target.com, check that below")
    ok = expect("Target nearest store", s, d, ["data.nearby_stores.stores.[].store_id", "data.nearby_stores.stores.[].location_name"])
    store = (values(d, "data.nearby_stores.stores.[].store_id") or ["3991"])[0] if ok else "3991"
    if ok and not values(d, "data.nearby_stores.stores.[].distance"):
        record("WARN", "Target store distance", "no distance field; the drive-distance filter won't apply to Target")

    s, d = redsky("plp_search_v2", {"keyword": UPC12, "count": 5, "offset": 0, "page": f"/s/{UPC12}", "pricing_store_id": store})
    expect("Target price by barcode", s, d, ["data.search.products.[].price.current_retail", "data.search.products.[].item.product_description.title"])

    s, body = fetch("https://www.target.com/")
    if not re.search(rb'apiKeyProduction\\?":\\?"[0-9a-f]{40}', body):
        record("WARN", "Target key refresh", f"HTTP {s}, apiKeyProduction not found in target.com HTML; the app can't recover if the key rotates")
    else:
        record("OK", "Target key refresh")


def wholefoods():
    s, d = fetch_json(f"https://api.zippopotam.us/us/{ZIP}")
    expect("ZIP geocoding (zippopotam)", s, d, ["places.[].latitude", "places.[].longitude"])
    # Westlake, Seattle: an open store from the bundled list
    # Whole Foods doesn't stock Frosted Flakes, so probe with something it does
    q = urllib.parse.urlencode({"text": "annies shells", "store": 10216, "limit": 12})
    s, d = fetch_json(f"https://www.wholefoodsmarket.com/api/search?{q}")
    if d is not None and not isinstance(d.get("results"), list):
        record("FAIL", "Whole Foods search", f"HTTP {s}, no results list (blocked or moved)")
    else:
        expect("Whole Foods search", s, d, ["results.[].name", "results.[].regularPrice", "results.[].slug"])
    s, d = fetch_json("https://www.wholefoodsmarket.com/api/stores/10216/summary")
    if d is not None and d.get("status") not in (None, "Open"):
        record("WARN", "Whole Foods store list", f"store 10216 is now {d.get('status')}; rerun scripts/wf-stores.py")


def flipp():
    sid = "".join(random.choices("0123456789", k=16))
    q = urllib.parse.urlencode({"locale": "en-us", "postal_code": ZIP, "q": "cereal", "sid": sid})
    s, d = fetch_json(f"https://backflipp.wishabi.com/flipp/items/search?{q}")
    if expect("Weekly ads (Flipp)", s, d, ["items.[].merchant_name", "items.[].name", "items.[].current_price"]):
        if not values(d, "items.[]._L1"):
            record("WARN", "Weekly ads category", "_L1 missing; the food-only filter is off and non-food ads may match")
        if "ecom_items" not in d:
            record("WARN", "Weekly ads online items", "ecom_items gone; CVS online prices will stop")


def openprices():
    q = urllib.parse.urlencode({"product_code": UPC, "currency": "USD", "size": 5})
    s, d = fetch_json(f"https://prices.openfoodfacts.org/api/v1/prices?{q}", ua=APP_UA)
    # few US reports exist, so an empty list is fine; the shape is what matters
    if d is not None and isinstance(d.get("items"), list):
        record("OK", "Open Prices")
    else:
        record("WARN", "Open Prices", f"HTTP {s}, no items list")


def kroger():
    cid, sec = os.environ.get("KROGER_ID"), os.environ.get("KROGER_SECRET")
    if not cid or not sec:
        record("WARN", "Kroger", "KROGER_ID / KROGER_SECRET not set, skipped")
        return
    auth = base64.b64encode(f"{cid}:{sec}".encode()).decode()
    s, d = fetch_json(
        "https://api.kroger.com/v1/connect/oauth2/token",
        headers={"Authorization": f"Basic {auth}", "Content-Type": "application/x-www-form-urlencoded"},
        data=b"grant_type=client_credentials&scope=product.compact",
    )
    if not expect("Kroger token", s, d, ["access_token"]):
        return
    h = {"Authorization": f"Bearer {d['access_token']}"}
    q = urllib.parse.urlencode({"filter.zipCode.near": ZIP, "filter.radiusInMiles": 15, "filter.limit": 20})
    s, d = fetch_json(f"https://api.kroger.com/v1/locations?{q}", headers=h)
    if not expect("Kroger stores", s, d, ["data.[].locationId", "data.[].chain", "data.[].name"]):
        return
    loc = values(d, "data.[].locationId")[0]
    # Kroger ids are the barcode without its check digit
    q = urllib.parse.urlencode({"filter.productId": UPC[:-1].zfill(13), "filter.locationId": loc})
    s, d = fetch_json(f"https://api.kroger.com/v1/products?{q}", headers=h)
    expect("Kroger price by barcode", s, d, ["data.[].items.[].price.regular", "data.[].items.[].size", "data.[].description"])
    q = urllib.parse.urlencode({"filter.term": TERM, "filter.locationId": loc, "filter.limit": 10})
    s, d = fetch_json(f"https://api.kroger.com/v1/products?{q}", headers=h)
    expect("Kroger search (better deals)", s, d, ["data.[].items.[].price.regular", "data.[].description"])


def amazon():
    key = os.environ.get("CANOPY_KEY")
    if not key:
        record("WARN", "Amazon (Canopy)", "CANOPY_KEY not set, skipped")
        return
    q = urllib.parse.urlencode({"searchTerm": "Kellogg's Frosted Flakes", "domain": "US", "limit": 20})
    s, d = fetch_json(f"https://rest.canopyapi.co/api/amazon/search?{q}", headers={"API-KEY": key}, timeout=40)
    if s in (402, 429):
        record("WARN", "Amazon (Canopy)", f"HTTP {s}: monthly allowance used up")
        return
    base = "data.amazonProductSearchResults.productResults.results.[]"
    expect("Amazon search (Canopy)", s, d, [f"{base}.title", f"{base}.price.value", f"{base}.url"])


def main():
    args = set(sys.argv[1:])
    catalogs()
    target()
    wholefoods()
    flipp()
    openprices()
    if "--kroger" in args:
        kroger()
    if "--amazon" in args:
        amazon()
    width = max(len(c) for _, c, _ in results)
    for level, name, detail in results:
        print(f"{level:<4}  {name:<{width}}  {detail}".rstrip())
    fails = sum(1 for r in results if r[0] == "FAIL")
    warns = sum(1 for r in results if r[0] == "WARN")
    print(f"\n{len(results)} checks, {fails} failed, {warns} warnings (ZIP {ZIP})")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
