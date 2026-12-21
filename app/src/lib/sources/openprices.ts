import type { Offer, Product } from '../api';
import { canonicalRetailer } from '../catalog';
import * as db from '../db';
import { fetchJson, qs, SourceError } from '../http';
import { unitPrice } from '../units';

// Open Food Facts' crowd-sourced shelf prices (ODbL); thin in the US but exact by barcode
const API = 'https://prices.openfoodfacts.org/api/v1/prices';
const DAY = 86400_000;

export async function openPricesOffers(p: Product, fresh = false): Promise<Offer[]> {
  const key = `op:offer:${p.upc}`;
  if (!fresh) {
    const cached = db.kvGet<Offer[]>(key);
    if (cached) return cached;
  }
  const since = new Date(Date.now() - 365 * DAY).toISOString().slice(0, 10);
  const { status, body } = await fetchJson(
    `${API}?${qs({ product_code: p.upc.padStart(13, '0'), currency: 'USD', date__gte: since, order_by: '-date', size: 50 })}`,
    { timeoutMs: 8000 },
  );
  if (status !== 200) throw new SourceError(`Open Prices answered ${status}`);
  // newest report per store
  const seen = new Set<string>();
  const out: Offer[] = [];
  for (const r of body?.items ?? []) {
    const loc = r.location ?? {};
    const where = loc.osm_brand || loc.osm_name;
    // a price with no store name can't be acted on
    if (!where) continue;
    const storeKey = `${where}|${loc.osm_address_city ?? ''}`;
    if (!r.price || seen.has(storeKey)) continue;
    seen.add(storeKey);
    const price = Number(r.price);
    out.push({
      retailer: canonicalRetailer(where),
      store: loc.osm_address_city ?? null,
      price,
      regular_price: r.price_without_discount ? Number(r.price_without_discount) : null,
      quantity: p.quantity,
      unit_price: unitPrice(price, p.quantity),
      url: null,
      in_stock: null,
      observed_at: new Date(r.date ?? r.created).toISOString(),
      kind: 'reference',
      match: 'upc',
      note: null,
      title: 'Reported by a shopper on Open Prices',
    });
  }
  db.kvPut(key, out, DAY);
  return out;
}
