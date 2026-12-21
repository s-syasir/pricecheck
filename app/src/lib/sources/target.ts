import type { Offer, Product } from '../api';
import * as db from '../db';
import { decodeEntities, fetchJson, fetchText, qs, SourceError } from '../http';
import { matchListing } from '../match';
import { parseQuantity, unitPrice } from '../units';

// RedSky is the API target.com's own pages call; the key is public in the site's HTML and rarely rotates
const BASE = 'https://redsky.target.com/redsky_aggregations/v1/web';
const FALLBACK_KEY = '9f36aeafbe60771e321a7cc95a78140772ab3e96';
const ONLINE_STORE = '3991';
const HOUR = 3600_000;
const DAY = 24 * HOUR;

type Store = { id: string; name: string; mi: number | null };

const visitorId = () => {
  let v = db.kvGet<string>('target:visitor');
  if (!v) {
    v = Array.from({ length: 32 }, () => '0123456789ABCDEF'[Math.floor(Math.random() * 16)]).join('');
    db.kvPut('target:visitor', v, 365 * DAY);
  }
  return v;
};

async function refreshKey(): Promise<string | null> {
  const html = await fetchText('https://www.target.com/');
  const m = html.match(/apiKeyProduction\\?":\\?"([0-9a-f]{40})/);
  if (!m) return null;
  db.kvPut('target:key', m[1], 30 * DAY);
  return m[1];
}

export async function redsky(path: string, params: Record<string, string | number>) {
  const key = db.kvGet<string>('target:key') ?? FALLBACK_KEY;
  let r = await fetchJson(`${BASE}/${path}?${qs({ key, channel: 'WEB', visitor_id: visitorId(), ...params })}`);
  if (r.status === 401 || r.status === 403) {
    const fresh = await refreshKey();
    if (fresh && fresh !== key) r = await fetchJson(`${BASE}/${path}?${qs({ key: fresh, channel: 'WEB', visitor_id: visitorId(), ...params })}`);
  }
  if (r.status !== 200 || !r.body?.data) throw new SourceError(`Target answered ${r.status}`);
  return r.body.data;
}

export async function nearestTargetStore(zip: string): Promise<Store | null> {
  if (!zip) return null;
  const cached = db.kvGet<Store | false>(`target:store2:${zip}`);
  if (cached !== null) return cached || null;
  const data = await redsky('nearby_stores_v1', { limit: 1, within: 30, place: zip });
  const s = data?.nearby_stores?.stores?.[0];
  const store = s ? { id: String(s.store_id), name: s.location_name, mi: typeof s.distance === 'number' ? s.distance : null } : false;
  db.kvPut(`target:store2:${zip}`, store, 30 * DAY);
  return store || null;
}

const inflight = new Map<string, Promise<Offer[]>>();

/** Shared by the Target row and the size check other sources do, so one product view makes one request. */
export function targetOffers(p: Product, zip: string, fresh = false): Promise<Offer[]> {
  const k = `${p.upc}:${zip}:${fresh}`;
  let pr = inflight.get(k);
  if (!pr) {
    pr = fetchTarget(p, zip, fresh).finally(() => inflight.delete(k));
    inflight.set(k, pr);
  }
  return pr;
}

async function fetchTarget(p: Product, zip: string, fresh: boolean): Promise<Offer[]> {
  const store = await nearestTargetStore(zip);
  const storeId = store?.id ?? ONLINE_STORE;
  const key = `target:offer:${p.upc}:${storeId}`;
  if (!fresh) {
    const cached = db.kvGet<Offer[]>(key);
    if (cached) return cached;
  }
  const code = p.upc.replace(/^0(?=\d{12}$)/, '');
  const data = await redsky('plp_search_v2', {
    keyword: code,
    count: 5,
    offset: 0,
    page: `/s/${code}`,
    pricing_store_id: storeId,
  });
  const out: Offer[] = [];
  for (const hit of data?.search?.products ?? []) {
    const price = hit.price?.current_retail ?? hit.price?.current_retail_min;
    if (!price) continue;
    const title = decodeEntities(hit.item?.product_description?.title ?? '');
    // keyword search falls back to fuzzy hits when the barcode is unknown, so check it's plausibly the item
    const m = matchListing(p, title);
    if (!m.brandOk && m.score < 0.4) continue;
    // the retailer's own listing beats Open Food Facts, which sometimes records a serving instead of the package
    const parsed = parseQuantity(title);
    const q = parsed ? { ...parsed, text: `${+parsed.value.toFixed(2)} ${parsed.unit}` } : p.quantity;
    const reg = hit.price?.reg_retail;
    out.push({
      retailer: 'Target',
      store: store?.name ?? 'Online',
      price,
      regular_price: reg && reg > price ? reg : null,
      quantity: q,
      unit_price: unitPrice(price, q),
      url: hit.item?.enrichment?.buy_url ?? null,
      in_stock: null,
      observed_at: new Date().toISOString(),
      kind: 'live',
      match: 'upc',
      note: null,
      title,
      distance_mi: store?.mi ?? null,
    });
    // a barcode search returns the item itself first; the rest are related products
    break;
  }
  db.kvPut(key, out, 6 * HOUR);
  return out;
}
