import type { Offer, Product } from '../api';
import * as db from '../db';
import { miles, zipToLatLng } from '../geo';
import { fetchJson, qs, SourceError } from '../http';
import { isSameItem, matchListing, shortQueries } from '../match';
import { unitPrice } from '../units';
import { WF_STORES } from './wfStores';

const HOUR = 3600_000;

type Store = { id: number; name: string; mi: number };

// wholefoodsmarket.com has no public ZIP lookup, so the store list ships with the app (scripts/wf-stores.py)
export async function nearestWholeFoods(zip: string): Promise<Store | null> {
  const here = await zipToLatLng(zip);
  let best: Store | null = null;
  for (const [id, name, lat, lng] of WF_STORES) {
    const mi = miles(here, { lat, lng });
    if (!best || mi < best.mi) best = { id, name, mi };
  }
  return best && best.mi < 40 ? best : null;
}

export async function wholeFoodsOffers(p: Product, zip: string, fresh = false): Promise<Offer[]> {
  if (!zip) throw new SourceError('Set your ZIP in Settings');
  const store = await nearestWholeFoods(zip);
  if (!store) return [];
  const key = `wf:offer:${p.upc}:${store.id}`;
  if (!fresh) {
    const cached = db.kvGet<Offer[]>(key);
    if (cached) return cached;
  }
  // search requires every word, so start specific and loosen until something comes back
  const { brand2, brand1, name2 } = shortQueries(p);
  let results: any[] = [];
  for (const text of [...new Set([brand2, brand1, name2])].filter((t) => t.length > 2)) {
    const { status, body } = await fetchJson(`https://www.wholefoodsmarket.com/api/search?${qs({ text, store: store.id, limit: 12 })}`);
    if (status !== 200) throw new SourceError(`Whole Foods answered ${status}`);
    if (!Array.isArray(body?.results)) throw new SourceError('Whole Foods sent no results (likely blocked)');
    results = body.results;
    if (results.length) break;
  }
  const ranked = results
    .map((r: any) => ({ r, m: matchListing(p, r.name ?? '', r.brand) }))
    .filter(({ r, m }: any) => r.regularPrice && m.brandOk && m.score >= 0.5)
    .sort((a: any, b: any) => Number(isSameItem(b.m)) - Number(isSameItem(a.m)) || b.m.score - a.m.score);
  const out: Offer[] = [];
  const top = ranked[0];
  if (top) {
    const { r, m } = top;
    const sale = [r.salePrice, r.incrementalSalePrice, r.primePrice].filter((x: any) => typeof x === 'number' && x > 0);
    const price = Math.min(r.regularPrice, ...sale);
    const q = m.quantity ?? (isSameItem(m) ? p.quantity : null);
    out.push({
      retailer: 'Whole Foods',
      store: store.name,
      distance_mi: store.mi,
      price,
      regular_price: price < r.regularPrice ? r.regularPrice : null,
      quantity: q,
      unit_price: unitPrice(price, q),
      url: r.slug ? `https://www.wholefoodsmarket.com/product/${r.slug}` : null,
      in_stock: null,
      observed_at: new Date().toISOString(),
      kind: 'live',
      match: 'name',
      note: isSameItem(m) ? null : 'Similar item',
      title: `${r.brand ? `${r.brand} ` : ''}${r.name}`,
    });
  }
  db.kvPut(key, out, 6 * HOUR);
  return out;
}
