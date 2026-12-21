import type { Offer, Product } from '../api';
import { knownRetailer } from '../catalog';
import * as db from '../db';
import { fetchJson, qs, SourceError } from '../http';
import { parseQuantity, unitPrice } from '../units';

// Kroger's public API covers all its banners, which around Seattle means Fred Meyer and QFC
const BASE = 'https://api.kroger.com/v1';
const HOUR = 3600_000;
const DAY = 24 * HOUR;

const CHAIN_NAMES: Record<string, string> = {
  FRED: 'Fred Meyer',
  FREDMEYER: 'Fred Meyer',
  'FRED MEYER STORES': 'Fred Meyer',
  QFC: 'QFC',
  KROGER: 'Kroger',
  RALPHS: 'Ralphs',
  'FRYS': "Fry's",
  'KING SOOPERS': 'King Soopers',
  SMITHS: "Smith's",
  DILLONS: 'Dillons',
  'HARRIS TEETER': 'Harris Teeter',
  MARIANOS: "Mariano's",
  PICKNSAVE: "Pick 'n Save",
};
const chainName = (c: string) => CHAIN_NAMES[c.toUpperCase()] ?? c.replace(/\b\w/g, (m) => m.toUpperCase()).replace(/\B\w/g, (m) => m.toLowerCase());

type Store = { id: string; chain: string; name: string };

// Kroger's product ids are the barcode without its check digit, padded to 13
const krogerId = (upc: string) => upc.slice(0, -1).padStart(13, '0');

export async function token(id: string, secret: string): Promise<string> {
  const k = `kroger:token:${id}`;
  const cached = db.kvGet<string>(k);
  if (cached) return cached;
  let res: Response;
  try {
    res = await fetch(`${BASE}/connect/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${id}:${secret}`)}` },
      body: 'grant_type=client_credentials&scope=product.compact',
    });
  } catch {
    throw new SourceError('Not reachable right now');
  }
  if (res.status === 401 || res.status === 400) throw new SourceError('Kroger rejected your key. Check it in Settings.');
  const body = await res.json().catch(() => null);
  if (!body?.access_token) throw new SourceError(`Kroger answered ${res.status}`);
  // refresh a minute early so a request never goes out with a just-expired token
  db.kvPut(k, body.access_token, Math.max(60, (body.expires_in ?? 1800) - 60) * 1000);
  return body.access_token;
}

export async function krogerApi(path: string, params: Record<string, string | number>, tok: string) {
  const r = await fetchJson(`${BASE}/${path}?${qs(params)}`, { headers: { Authorization: `Bearer ${tok}` } });
  if (r.status === 401) throw new SourceError('Kroger rejected your key. Check it in Settings.');
  if (r.status !== 200) throw new SourceError(`Kroger answered ${r.status}`);
  return r.body;
}

/** Nearest store of each Kroger banner near the ZIP, so Fred Meyer and QFC both get checked. */
export async function nearbyStores(zip: string, tok: string): Promise<Store[]> {
  const k = `kroger:stores:${zip}`;
  const cached = db.kvGet<Store[]>(k);
  if (cached) return cached;
  const body = await krogerApi('locations', { 'filter.zipCode.near': zip, 'filter.radiusInMiles': 15, 'filter.limit': 20 }, tok);
  const out: Store[] = [];
  for (const l of body?.data ?? []) {
    // chain codes are terse ('FRED'), the store name usually spells it out
    const chain = knownRetailer(l.name ?? '') ?? chainName(l.chain ?? 'Kroger');
    if (out.some((s) => s.chain === chain)) continue;
    out.push({ id: l.locationId, chain, name: l.name ?? chain });
  }
  db.kvPut(k, out, 30 * DAY);
  return out;
}

export async function krogerOffers(p: Product, zip: string, id: string, secret: string, fresh = false): Promise<Offer[]> {
  if (!id || !secret) throw new SourceError('Add your Kroger key in Settings');
  if (!zip) throw new SourceError('Set your ZIP in Settings');
  const key = `kroger:offer:${p.upc}:${zip}`;
  if (!fresh) {
    const cached = db.kvGet<Offer[]>(key);
    if (cached) return cached;
  }
  const tok = await token(id, secret);
  const stores = await nearbyStores(zip, tok);
  const out: Offer[] = [];
  await Promise.all(
    stores.map(async (s) => {
      const body = await krogerApi('products', { 'filter.productId': krogerId(p.upc), 'filter.locationId': s.id }, tok).catch(() => null);
      const prod = body?.data?.[0];
      const item = prod?.items?.[0];
      const regular = item?.price?.regular;
      if (!regular) return;
      const promo = item.price.promo > 0 && item.price.promo < regular ? item.price.promo : null;
      const price = promo ?? regular;
      const q = parseQuantity(item.size) ?? p.quantity;
      out.push({
        retailer: s.chain,
        store: s.name,
        price,
        regular_price: promo ? regular : null,
        quantity: q,
        unit_price: unitPrice(price, q),
        url: prod.productId ? `https://www.kroger.com/p/item/${prod.productId}` : null,
        in_stock: item.inventory?.stockLevel ? item.inventory.stockLevel !== 'TEMPORARILY_OUT_OF_STOCK' : null,
        observed_at: new Date().toISOString(),
        kind: 'live',
        match: 'upc',
        note: null,
      });
    }),
  );
  db.kvPut(key, out, 6 * HOUR);
  return out;
}
