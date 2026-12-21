import { alternatives, type Alt } from './alternatives';
import * as catalog from './catalog';
import * as db from './db';
import { amazonOffers } from './sources/amazon';
import { flippOffers } from './sources/flipp';
import { krogerOffers } from './sources/kroger';
import { openPricesOffers } from './sources/openprices';
import { targetOffers } from './sources/target';
import { wholeFoodsOffers } from './sources/wholefoods';
import { getSettings } from './store';
import { allowed, rememberStores } from './stores';
import { sameSize } from './match';
import { normalizeUpc, upcCheckOk } from './units';

export type Quantity = { value: number; unit: string; kind: 'weight' | 'volume' | 'count'; text: string };

export type Product = {
  upc: string;
  name: string;
  brand: string | null;
  size_text: string | null;
  quantity: Quantity | null;
  image_url: string | null;
  sources: string[];
};

export type Offer = {
  retailer: string;
  store: string | null;
  price: number;
  regular_price: number | null;
  quantity: Quantity | null;
  unit_price: number | null;
  url: string | null;
  in_stock: boolean | null;
  observed_at: string;
  kind: 'live' | 'ad' | 'reference' | 'manual';
  match: 'upc' | 'name';
  note: string | null;
  /** what the retailer calls it, shown when matched by name */
  title?: string | null;
  /** how far the store is, when the source knows */
  distance_mi?: number | null;
};

export type SourceResult = { source: string; offers: Offer[]; error: string | null };
export type SourceInfo = { id: string; label: string; enabled: boolean; reason: string | null };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type SourceDef = { id: string; label: string; needsZip: boolean; needsKey?: 'kroger' | 'canopy' };

export const SOURCE_DEFS: SourceDef[] = [
  { id: 'target', label: 'Target', needsZip: false },
  { id: 'kroger', label: 'Fred Meyer & QFC', needsZip: true, needsKey: 'kroger' },
  { id: 'wholefoods', label: 'Whole Foods', needsZip: true },
  { id: 'flipp', label: 'Weekly ads', needsZip: true },
  { id: 'amazon', label: 'Amazon', needsZip: false, needsKey: 'canopy' },
  { id: 'openprices', label: 'Open Prices', needsZip: false },
  { id: 'reference', label: 'Web snapshots', needsZip: false },
  { id: 'manual', label: 'Your prices', needsZip: false },
];

/** Open Food Facts sometimes records a serving as the size; Target's barcode match carries the real package size. */
async function withRetailerSize(p: Product, zip: string, disabled: string[]): Promise<Product> {
  if (disabled.includes('target')) return p;
  try {
    const q = (await targetOffers(p, zip))[0]?.quantity;
    if (!q || sameSize(q, p.quantity)) return p;
    const fixed = { ...p, quantity: q, size_text: q.text };
    db.putProduct(fixed);
    return fixed;
  } catch {
    return p;
  }
}

async function sourceInfos(): Promise<SourceInfo[]> {
  const s = await getSettings();
  return SOURCE_DEFS.map((d) => {
    const off = s.disabledSources.includes(d.id);
    const noZip = d.needsZip && !s.zip;
    const noKey = (d.needsKey === 'kroger' && !(s.krogerId && s.krogerSecret)) || (d.needsKey === 'canopy' && !s.canopyKey);
    // a source waiting on a key is a choice not made yet, not a failure, so it reads like 'Turned off'
    const reason = off || noKey ? 'Turned off' : noZip ? 'Set your ZIP in Settings' : null;
    return { id: d.id, label: d.label, enabled: !off && !noZip && !noKey, reason };
  });
}

function validUpc(code: string) {
  const upc = normalizeUpc(code);
  if (!upcCheckOk(upc)) throw new ApiError(422, `'${code}' is not a valid barcode`);
  return upc;
}

async function wrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, (e as Error).message || 'Something went wrong');
  }
}

// everything runs on the phone; the shape matches the old server API so screens didn't need rewiring
export const api = {
  sources: sourceInfos,
  product: (code: string) =>
    wrap(async () => {
      const p = await catalog.lookup(validUpc(code));
      if (!p) throw new ApiError(404, 'Product not found in any catalog');
      return p;
    }),
  search: (q: string) => wrap(() => catalog.search(q)),
  offers: (source: string, code: string, fresh = false): Promise<SourceResult> =>
    wrap(async () => {
      const upc = validUpc(code);
      const p = await catalog.lookup(upc);
      if (!p) throw new ApiError(404, 'Unknown product');
      try {
        const s = await getSettings();
        const { zip, disabledSources } = s;
        // every source but Target itself prices per unit off the size, so use the corrected one
        const q = source === 'target' ? p : await withRetailerSize(p, zip, disabledSources);
        const fetchers: Record<string, () => Promise<Offer[]> | Offer[]> = {
          target: () => targetOffers(p, zip, fresh),
          kroger: () => krogerOffers(q, zip, s.krogerId, s.krogerSecret, fresh),
          amazon: () => amazonOffers(q, s.canopyKey, fresh),
          wholefoods: () => wholeFoodsOffers(q, zip, fresh),
          flipp: () => flippOffers(q, zip, fresh),
          openprices: () => openPricesOffers(q, fresh),
          reference: () => catalog.referenceOffers(q, fresh),
          manual: () => db.manualOffers(upc, q.size_text),
        };
        const offers = (await fetchers[source]?.()) ?? [];
        rememberStores(offers);
        return { source, offers: offers.filter((o) => allowed(o, s)), error: null };
      } catch (e) {
        // one flaky source must not sink the whole comparison
        return { source, offers: [], error: (e as Error).message };
      }
    }),
  /** cheaper-per-unit options within the size window: other sizes and other brands */
  alternatives: (code: string, fresh = false): Promise<Alt[]> =>
    wrap(async () => {
      const upc = validUpc(code);
      const p = await catalog.lookup(upc);
      if (!p) return [];
      const s = await getSettings();
      const alts = await alternatives(await withRetailerSize(p, s.zip, s.disabledSources), fresh);
      return alts.filter((a) => allowed(a, s));
    }),
  addManual: async (body: { upc: string; retailer: string; store?: string; price: number; size_text?: string; note?: string }) => {
    if (body.price <= 0) throw new ApiError(422, 'Price must be positive');
    db.addManual({ ...body, upc: validUpc(body.upc), retailer: catalog.canonicalRetailer(body.retailer) });
    return { ok: true };
  },
};
