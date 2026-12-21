import type { Offer, Product } from './api';
import { canonicalRetailer } from './catalog';
import * as db from './db';
import { decodeEntities, fetchJson, qs } from './http';
import { matchListing, sameProduct, sameSize, shortQueries, tokens } from './match';
import { amazonCached } from './sources/amazon';
import { krogerApi, nearbyStores, token } from './sources/kroger';
import { redsky, nearestTargetStore } from './sources/target';
import { nearestWholeFoods } from './sources/wholefoods';
import { getSettings } from './store';
import { parseQuantity, unitPrice } from './units';

// "within reason": a 24 oz box is a fair suggestion for a 12 oz scan, a 39.5 oz one ties up too much
export const MAX_SIZE_RATIO = 2.2;
const MIN_SIZE_RATIO = 0.5;
const HOUR = 3600_000;

export type Alt = Offer & { relation: 'size' | 'brand' };

export const dealKey = (a: Alt) => `${a.retailer}|${a.quantity?.text}|${a.price}`;

/** Cheapest unit price among the exact item's comparable offers. */
export function bestUnitOf(offers: Offer[]): number | null {
  const units = offers.filter((o) => o.unit_price != null && !o.note).map((o) => o.unit_price!);
  return units.length ? Math.min(...units) : null;
}

/** Options 3%+ cheaper per unit, and the one worth headlining (5%+, same product in another size first). */
export function betterDeals(alts: Alt[], bestUnit: number | null) {
  const better = alts.filter((a) => a.unit_price != null && (bestUnit == null || a.unit_price < bestUnit * 0.97)).slice(0, 6);
  const winners = bestUnit != null ? better.filter((a) => a.unit_price! <= bestUnit * 0.95) : [];
  return { better, top: winners.find((a) => a.relation === 'size') ?? winners[0] ?? null };
}

const nameOnly = (p: Product) => {
  const brand = new Set(tokens(p.brand ?? ''));
  return tokens(p.name).filter((w) => !brand.has(w));
};

/** Same kind of thing: most of the product's own words (brand aside) appear in the listing. */
function sameKind(p: Product, title: string) {
  const want = nameOnly(p);
  const have = new Set(tokens(title));
  if (!want.length) return false;
  return want.filter((w) => have.has(w)).length / want.length >= 0.6;
}

function classify(p: Product, title: string, brand: string | null, price: number, base: Omit<Alt, 'relation' | 'quantity' | 'unit_price' | 'price' | 'title'>): Alt | null {
  const q = parseQuantity(title);
  if (!q || !p.quantity || q.kind !== p.quantity.kind || !price) return null;
  const ratio = q.value / p.quantity.value;
  if (ratio < MIN_SIZE_RATIO || ratio > MAX_SIZE_RATIO) return null;
  const m = matchListing(p, title, brand);
  const family = m.brandOk && m.score >= 0.6 && sameProduct(p, title, brand);
  // flavors and variants of the same brand still count as other options, just not as the same product
  if (!family && !(m.brandOk && m.score >= 0.6) && !sameKind(p, `${brand ?? ''} ${title}`)) return null;
  if (m.brandOk && m.score >= 0.6 && !family && sameSize(q, p.quantity)) return null;
  // the scanned item itself is already in the main list
  if (family && sameSize(q, p.quantity)) return null;
  return {
    ...base,
    price,
    quantity: { ...q, text: `${+q.value.toFixed(2)} ${q.unit}` },
    unit_price: unitPrice(price, q),
    title: `${brand && !title.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ` : ''}${title}`,
    relation: family ? 'size' : 'brand',
  };
}

const now = () => new Date().toISOString();
const baseOffer = (retailer: string, store: string | null, kind: Offer['kind'], url: string | null) => ({
  retailer,
  store,
  regular_price: null,
  url,
  in_stock: null,
  observed_at: now(),
  kind,
  match: 'name' as const,
  note: null,
});

async function fromTarget(p: Product, zip: string, queries: string[]): Promise<Alt[]> {
  const store = await nearestTargetStore(zip);
  const storeId = store?.id ?? '3991';
  const out: Alt[] = [];
  for (const keyword of queries) {
    const data = await redsky('plp_search_v2', { keyword, count: 24, offset: 0, page: `/s/${keyword}`, pricing_store_id: storeId });
    for (const hit of data?.search?.products ?? []) {
      const title = decodeEntities(hit.item?.product_description?.title ?? '');
      const brand = hit.item?.primary_brand?.name ?? null;
      const a = classify(p, title, brand, hit.price?.current_retail, { ...baseOffer('Target', store?.name ?? 'Online', 'live', hit.item?.enrichment?.buy_url ?? null), distance_mi: store?.mi ?? null });
      if (a) out.push(a);
    }
  }
  return out;
}

async function fromKroger(p: Product, zip: string, id: string, secret: string, queries: string[]): Promise<Alt[]> {
  const tok = await token(id, secret);
  const out: Alt[] = [];
  for (const s of await nearbyStores(zip, tok)) {
    for (const term of queries) {
      const body = await krogerApi('products', { 'filter.term': term, 'filter.locationId': s.id, 'filter.limit': 30 }, tok).catch(() => null);
      for (const prod of body?.data ?? []) {
        const it = prod.items?.[0];
        const reg = it?.price?.regular;
        if (!reg) continue;
        const price = it.price.promo > 0 && it.price.promo < reg ? it.price.promo : reg;
        // Kroger keeps the size in its own field, so put it where classify() reads sizes from
        const title = `${decodeEntities(prod.description ?? '')} ${it.size ?? ''}`.replace(/[®™]/g, '');
        const a = classify(p, title, prod.brand ?? null, price, {
          ...baseOffer(s.chain, s.name, 'live', prod.productId ? `https://www.kroger.com/p/item/${prod.productId}` : null),
          regular_price: price < reg ? reg : null,
        });
        if (a) out.push(a);
      }
    }
  }
  return out;
}

async function fromAmazon(p: Product): Promise<Alt[]> {
  return (amazonCached(p.upc) ?? []).flatMap((h) => {
    const a = classify(p, h.title, null, h.price, baseOffer('Amazon', 'Online', 'live', h.url));
    return a ? [a] : [];
  });
}

async function fromWholeFoods(p: Product, zip: string, queries: string[]): Promise<Alt[]> {
  const store = await nearestWholeFoods(zip);
  if (!store) return [];
  const out: Alt[] = [];
  for (const text of queries) {
    const { status, body } = await fetchJson(`https://www.wholefoodsmarket.com/api/search?${qs({ text, store: store.id, limit: 30 })}`);
    if (status !== 200) continue;
    for (const r of body?.results ?? []) {
      const sale = [r.salePrice, r.incrementalSalePrice, r.primePrice].filter((x: any) => typeof x === 'number' && x > 0);
      const price = r.regularPrice ? Math.min(r.regularPrice, ...sale) : 0;
      const a = classify(p, r.name ?? '', r.brand ?? null, price, { ...baseOffer('Whole Foods', store.name, 'live', r.slug ? `https://www.wholefoodsmarket.com/product/${r.slug}` : null), distance_mi: store.mi });
      if (a) out.push(a);
    }
  }
  return out;
}

async function fromFlipp(p: Product, zip: string, queries: string[]): Promise<Alt[]> {
  const sid = Array.from({ length: 16 }, () => Math.floor(Math.random() * 10)).join('');
  const out: Alt[] = [];
  for (const q of queries) {
    const { status, body } = await fetchJson(`https://backflipp.wishabi.com/flipp/items/search?${qs({ locale: 'en-us', postal_code: zip, q, sid })}`);
    if (status !== 200) continue;
    for (const it of body?.items ?? []) {
      if (!it.merchant_name || !it.name || !it.current_price) continue;
      const a = classify(p, it.name, null, it.current_price, {
        ...baseOffer(canonicalRetailer(it.merchant_name), null, 'ad', null),
        observed_at: it.valid_from ?? now(),
      });
      if (a) out.push(a);
    }
  }
  return out;
}

/** Other sizes of this product and other brands of the same thing, nearby, within the size window, cheapest per unit first. */
export async function alternatives(p: Product, fresh = false): Promise<Alt[]> {
  if (!p.quantity) return [];
  const { zip, disabledSources, krogerId, krogerSecret, canopyKey } = await getSettings();
  const key = `alts:${p.upc}:${zip}`;
  if (!fresh) {
    const cached = db.kvGet<Alt[]>(key);
    if (cached) return cached;
  }
  const { brand2, name2 } = shortQueries(p);
  const queries = [...new Set([brand2, name2])].filter((q) => q.length > 2);
  const on = (id: string) => !disabledSources.includes(id);
  const jobs: Promise<Alt[]>[] = [];
  if (on('target')) jobs.push(fromTarget(p, zip, queries));
  if (zip && on('kroger') && krogerId && krogerSecret) jobs.push(fromKroger(p, zip, krogerId, krogerSecret, queries));
  if (zip && on('wholefoods')) jobs.push(fromWholeFoods(p, zip, queries));
  // only reuses the price list's search, so background checks never spend Amazon lookups
  if (on('amazon') && canopyKey) jobs.push(fromAmazon(p));
  if (zip && on('flipp')) jobs.push(fromFlipp(p, zip, queries));
  const all = (await Promise.all(jobs.map((j) => j.catch(() => [] as Alt[])))).flat();
  // one row per retailer + listing
  const seen = new Set<string>();
  const out = all
    .filter((a) => {
      const k = `${a.retailer}|${a.title?.toLowerCase()}|${a.price}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.unit_price ?? Infinity) - (b.unit_price ?? Infinity))
    .slice(0, 30);
  db.kvPut(key, out, 6 * HOUR);
  return out;
}
