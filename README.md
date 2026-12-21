# PriceCheck

A private grocery price checker for Android. Scan a barcode, search by name, snap the box, or photograph a receipt, then see where it's cheapest by total price or per ounce, including bigger sizes that are a better deal (within reason).

Everything runs on the phone. There is no account, no backend, no analytics and no ads. Photos are read on-device; only if you ask does one go to an [Ollama](https://ollama.com) server you run yourself. API keys you add are stored only on the phone.

<p><img src="fastlane/metadata/android/en-US/images/phoneScreenshots/1.png" width="200" alt="Best price per ounce"> <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/3.png" width="200" alt="Better deals nearby"> <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/4.png" width="200" alt="Shopping list trip plan"> <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/6.png" width="200" alt="Your stores"></p>

More screenshots are in [`fastlane/metadata/android/en-US/images/phoneScreenshots`](fastlane/metadata/android/en-US/images/phoneScreenshots).

## Features

- **Compare** every store's price for the exact item, ranked by total or per unit
- **Better deals nearby**: other sizes and similar items that are cheaper per unit, limited to 0.5×–2.2× the size you scanned
- **Shopping list** with a trip plan: cheapest single store, or the best two-store split when it's worth the extra stop
- **Receipt scanning**: on-device OCR saves every line as your price at that store
- **Your stores**: pick where you shop and how far you'll drive; everything else is hidden
- **Price alerts** when a watched item drops, or another size becomes a better deal
- **Photo identify**: read the label on-device, optional fallback to your own vision model

## Install

Download the APK from [Releases](https://github.com/s-syasir/pricecheck/releases). Android 7.0 or newer. Releases are signed with this certificate (SHA-256), which you can check with [AppVerifier](https://github.com/soupslurpr/AppVerifier):

```
1a:75:1e:06:ba:a3:5b:b5:03:40:de:a9:ea:84:71:3d:f0:43:ac:78:c5:ec:5d:8c:18:67:10:40:34:55:65:98
```

## Permissions

| Permission | Why |
| --- | --- |
| Internet, network state | Look up products and prices |
| Camera | Scan barcodes, labels and receipts |
| Notifications | Price and better-deal alerts |
| Run at startup, wake lock, foreground service | Re-schedule and finish the background price check |
| Vibrate | Haptic feedback |

No location (stores are picked from the ZIP you type), no contacts, no microphone, no storage access. Receipt photos from the gallery go through Android's photo picker, which only shares the one you choose. Unused permissions that Expo libraries add by default (Google push, Play install referrer, launcher badges, overlay) are stripped in `app.json`.

## How it works

```
 barcode / name / photo / receipt
            │
            ▼
 product catalogs ──> product (name, brand, size)
 (Open Food Facts, UPCitemdb)        │
                                     ▼
          ┌── price sources, called straight from the phone ──┐
          │ Kroger · Target · Whole Foods · Amazon ·           │
          │ weekly ads · Open Prices · web snapshots · yours   │
          └──────────────────────┬─────────────────────────────┘
                                 ▼
        match by barcode, or by brand + words + size
                                 ▼
        rank by total or per unit, filter to your stores
                                 ▼
     product screen · better deals · list trip plan · alerts
```

There is no server. Results are cached in SQLite on the phone (prices for 6 hours, products for 30 days), and settings, keys, lists, receipts and your prices never leave it.

## Getting started

1. Build the APK (see [Building](#building)) or run a dev build with `npx expo run:android`.
2. In Settings, enter your ZIP. Target, Whole Foods, weekly ads and Open Prices work with no keys.
3. Optional keys, all free and stored only on the phone:
   - **Kroger** (Fred Meyer, QFC, Ralphs, King Soopers...): register an app at [developer.kroger.com](https://developer.kroger.com) in the Production environment with the Products and Locations APIs, and paste the Client ID and Secret.
   - **Amazon**: an API key from [Canopy](https://canopyapi.co). The app stops at 90 lookups a month so the free 100 is never exceeded.
   - **Ollama**: the address of your own server (e.g. over Tailscale) and a vision model such as `qwen3-vl:8b`.

US stores only for now.

**Tip:** scanning the barcode is the most reliable way in. Name search depends on Open Food Facts and UPCitemdb, which cover popular products well but miss some store brands and regional items; if search can't find something, scan it.

## Data sources

### Prices

| Source | Freshness | Match | API | Setup |
|---|---|---|---|---|
| Kroger (Fred Meyer, QFC) | live shelf + sale price, nearest store of each banner | barcode | official, free developer key | Settings: Client ID + Secret from developer.kroger.com (Production, Products + Locations) |
| Target (RedSky) | live shelf price, nearest store (online without a ZIP) | barcode | unofficial: the API target.com's own pages call; public key re-read from its HTML on 401/403 | none |
| Whole Foods | live store price incl. sale and Prime price, nearest open store | name + size | unofficial site search; store list bundled (`scripts/wf-stores.py`) | ZIP |
| Amazon (via Canopy) | live search results | name + size, multi-packs dropped | paid reseller, 100 free/month; the app stops at 90 so it never bills | Settings: Canopy API key |
| Weekly ads (Flipp) | this week's flyer, sale items only, ~45 chains (Costco, Walmart, Safeway, Grocery Outlet, Sprouts...) plus CVS online | name | unofficial `backflipp.wishabi.com` | ZIP |
| Your prices / receipts | as fresh as when you saved them | barcode | on-device | none |
| Open Prices | crowd reports up to 1 year old, sparse in the US | barcode | official, open data (ODbL) | none |
| Web snapshots (UPCitemdb) | often months old, up to 1 year (older dropped); Walmart, Amazon etc. | barcode | official free trial tier, ~100 requests/day per IP | none |

Live sources count toward "best price" first; weekly ads next; snapshots and Open Prices are labeled and rank last on ties. Trip planning skips snapshots, and Amazon is only used there when already looked up, so a long list can't spend the monthly allowance. Background alerts never call Amazon.

### Product catalogs (names, sizes, photos; no prices)

| Source | Use |
|---|---|
| Open Food Facts | barcode lookup and name search (newer search server first, the older site search as fallback) |
| Open Products / Beauty / Pet Food Facts | barcode fallback for household goods, cosmetics, pet food |
| UPCitemdb | non-food lookup, missing sizes and photos, search when OFF comes up thin |
| Ollama (your AI PC) | photo identify fallback when on-device text recognition misses; Settings: address + model (default `qwen3-vl:8b`) |

Every request gets one retry on a dropped connection or gateway error, and a lookup only reports "can't reach the catalog" when every catalog failed.

### Not available

- **Walmart live prices**: walmart.com blocks scripted requests; the affiliate API was skipped (too much personal info). Walmart sales come through weekly ads, and Walmart receipts print barcodes, so scanned receipts match exactly.
- **Costco, WinCo, Trader Joe's, Safeway/Albertsons, Aldi**: no public API and their sites block scripted requests. WinCo publishes no prices. Use weekly ads and receipts.
- **Best Buy**: skipped on purpose.

### Matching

Name-matched offers count toward "best price" only when brand, most words and the size agree, and no flavor words are added (so a Strawberry Milkshake box never stands in for the original); otherwise they show as "Similar item". Open Food Facts sizes are sometimes a serving, so Target's barcode match supplies the real package size before name matching.

**Better deals nearby** (`lib/alternatives.ts`): other sizes of the same product and similar items from Kroger, Target, Whole Foods, Amazon and weekly ads, only within 0.5×–2.2× the scanned size so bulk suggestions stay reasonable, and only when cheaper per unit than the best exact match.

**Your stores** (Settings): pick the stores you shop at and how far you'll drive; everything else is hidden from prices, deals, list plans and alerts. Your own prices always count.

## Photo identify

1. ML Kit text recognition (bundled model, no Play Services) reads the label on the phone.
2. The largest text becomes the search; the package size is pulled from the label.
3. Results are ranked by word overlap with the label, plus a boost when the size matches.
4. "None of these" sends the photo to Ollama, whose answer is searched and ranked the same way.

## Price alerts

Tap Watch price on a product. A background task (about twice a day) rechecks watched items and posts a local notification when the cheapest price drops, or when another size of the same product becomes at least 5% cheaper per unit (once per deal).

## Shopping list

Add products from any price screen or by name. The list prices every item from the same sources and shows the cheapest single store, the best two-store split when it covers more items or saves at least $2 / 5%, and the every-item-at-its-cheapest floor. Items are grouped by store for the trip.

## Receipts

Photograph a receipt; ML Kit reads it on the phone. Rows are rebuilt from text positions, totals/tax/tenders are skipped, coupons come off the item above, and "2 @ 1.99" lines set the per-item price. Lines match products by printed barcode (Walmart prints them) or by receipt abbreviations against products already looked up. Saved lines become your prices at that store and tick items off the list.

## Repo layout

- `app/` Expo / React Native app (Android now, iOS from the same code). Price sources are in `app/src/lib/sources/`.
- `scripts/` build helpers and `source_probe.py`, which checks every price source still answers the way the app expects.
- `server/` an earlier FastAPI backend, unused. Kept as reference.

## Building

```sh
cd app
npm install
npx tsc --noEmit && npx expo lint
npx expo run:android            # dev build on a device or emulator
```

`scripts/build-apk.sh` makes a standalone release APK, and `scripts/release.sh` wraps it for GitHub Releases (see [docs/RELEASING.md](docs/RELEASING.md)). Both sign with your debug keystore. Machine-specific paths (a separate build folder, where to copy the APK) go in `scripts/local.env`; see `scripts/local.env.example`. If the repo lives on a filesystem that can't run builds (NTFS), set `PRICECHECK_BUILD` and use `scripts/sync-build.sh` to mirror it.

## Checking the sources

```sh
python3 scripts/source_probe.py          # keyless sources
KROGER_ID=... KROGER_SECRET=... python3 scripts/source_probe.py --kroger
CANOPY_KEY=... python3 scripts/source_probe.py --amazon   # spends 1 Canopy lookup
```

A GitHub Action runs the keyless and Kroger checks weekly and opens an issue when one fails.

## Disclaimer

Not affiliated with any retailer. Several sources are the unofficial endpoints the stores' own websites use; they can change or disappear without notice, and prices shown may differ from the shelf. Respect each service's terms and rate limits. Personal, non-commercial use.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
