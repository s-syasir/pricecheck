import type { Offer, Product } from '../api';
import { canonicalRetailer } from '../catalog';
import * as db from '../db';
import { fetchJson, qs, SourceError } from '../http';
import { isSameItem, matchListing, shortQueries, type Match } from '../match';
import { unitPrice } from '../units';

// Flipp aggregates the weekly ads of most US chains (Costco, Grocery Outlet, Safeway, Fred Meyer, Walmart, ...)
const SEARCH = 'https://backflipp.wishabi.com/flipp/items/search';
const HOUR = 3600_000;
const FOOD = 'Food, Beverages & Tobacco';

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** "2/$5" is listed as current_price 5; the shelf decision is per item. */
function perItem(price: number, story: string | null, pre: string | null): number {
  const m = `${pre ?? ''} ${story ?? ''}`.match(/(\d+)\s*(?:\/|for)\s*\$\s*(\d+(?:\.\d+)?)/i);
  if (m && Math.abs(Number(m[2]) - price) < 0.01) return price / Number(m[1]);
  return price;
}

type Cand = { o: Offer; m: Match };

export async function flippOffers(p: Product, zip: string, fresh = false): Promise<Offer[]> {
  if (!zip) throw new SourceError('Set your ZIP in Settings');
  const key = `flipp:offer:${p.upc}:${zip}`;
  if (!fresh) {
    const cached = db.kvGet<Offer[]>(key);
    if (cached) return cached;
  }
  const sid = Array.from({ length: 16 }, () => Math.floor(Math.random() * 10)).join('');
  const { name2, brand1 } = shortQueries(p);
  const queries = [...new Set([name2, brand1])].filter((q) => q.length > 2);
  const pages = await Promise.all(
    queries.map((q) => fetchJson(`${SEARCH}?${qs({ locale: 'en-us', postal_code: zip, q, sid })}`)),
  );
  if (pages.every((r) => r.status !== 200)) throw new SourceError(`Flipp answered ${pages[0]?.status}`);
  const body = {
    items: pages.flatMap((r) => r.body?.items ?? []),
    ecom_items: pages.flatMap((r) => r.body?.ecom_items ?? []),
  };

  const isFood = p.sources.includes('openfoodfacts');
  const best = new Map<string, Cand>();
  const consider = (c: Cand) => {
    const prev = best.get(c.o.retailer);
    if (!prev || c.m.score > prev.m.score || (c.m.score === prev.m.score && c.o.price < prev.o.price)) best.set(c.o.retailer, c);
  };

  for (const it of body?.items ?? []) {
    if (!it.current_price || !it.merchant_name || !it.name) continue;
    // a food product shouldn't match a brand-licensed bracelet or slippers in a department store ad
    if (isFood && it._L1 && it._L1 !== FOOD) continue;
    const m = matchListing(p, it.name);
    // ad copy is generic ("General Mills Cereal"), so the brand must match and much of the name
    if (!m.brandOk || m.score < 0.5) continue;
    const price = perItem(it.current_price, it.sale_story, it.pre_price_text);
    const q = m.quantity ?? (isSameItem(m) ? p.quantity : null);
    const terms = [it.sale_story, it.post_price_text].filter(Boolean).join(' · ');
    consider({
      m,
      o: {
        retailer: canonicalRetailer(it.merchant_name),
        store: null,
        price,
        regular_price: it.original_price && it.original_price > price ? it.original_price : null,
        quantity: q,
        unit_price: unitPrice(price, q),
        url: null,
        in_stock: null,
        observed_at: it.valid_from ?? new Date().toISOString(),
        kind: 'ad',
        match: 'name',
        note: isSameItem(m) ? null : 'Similar item',
        title: `${it.name}${terms ? ` · ${terms}` : ''}${it.valid_to ? ` · until ${shortDate(it.valid_to)}` : ''}`,
      },
    });
  }

  // retailers' online catalogs Flipp mirrors (mostly CVS)
  for (const it of body?.ecom_items ?? []) {
    if (!it.current_price || !it.merchant || !it.name) continue;
    const m = matchListing(p, it.name);
    // online catalogs are full of near-misses (cups, multipacks, merch), so only the exact item
    if (!isSameItem(m)) continue;
    const q = m.quantity ?? (isSameItem(m) ? p.quantity : null);
    consider({
      m,
      o: {
        retailer: canonicalRetailer(it.merchant),
        store: 'Online',
        price: it.current_price,
        regular_price: it.original_price && it.original_price > it.current_price ? it.original_price : null,
        quantity: q,
        unit_price: unitPrice(it.current_price, q),
        url: null,
        in_stock: null,
        observed_at: new Date().toISOString(),
        kind: 'live',
        match: 'name',
        note: isSameItem(m) ? null : 'Similar item',
        title: it.name,
      },
    });
  }

  const out = [...best.values()].map((c) => c.o);
  db.kvPut(key, out, 6 * HOUR);
  return out;
}
