import type { Offer, Product } from '../api';
import * as db from '../db';
import { fetchJson, qs, SourceError } from '../http';
import { isSameItem, matchListing, sameProduct, tokens } from '../match';
import { unitPrice } from '../units';

// Amazon has no free official API for people without affiliate sales; Canopy resells search results, 100 free a month
const API = 'https://rest.canopyapi.co/api/amazon/search';
// Canopy gives 100 free and bills past that; stopping at 90 leaves room for lookups this counter can't see
const MONTHLY_CAP = 90;
const DAY = 86400_000;

export type AmazonHit = { title: string; price: number; url: string | null };

const monthKey = () => `amz:count:${new Date().toISOString().slice(0, 7)}`;

// multi-packs would read as a pricey single box, so they're left out
const MULTIPACK = /pack of \d|\(\s*\d+\s*(pack|pk|count)\s*\)|\b\d+\s*-?\s*pack\b|\bcase of\b|\bbundle\b|variety pack/i;
// "25.2oz 12 Count" is a box of cups: a weight plus a count means several of something
const SIZE_AND_COUNT = /\d\s*(oz|ounce|lb|g|ml|fl)\b.*\b([2-9]|\d{2,})\s*(count|ct|cups|pouches|bags|boxes)\b/i;

export const cleanHits = (results: any[]): AmazonHit[] =>
  results.flatMap((r: any) =>
    r?.title && r.price?.value > 0 && !MULTIPACK.test(r.title) && !SIZE_AND_COUNT.test(r.title) ? [{ title: r.title, price: r.price.value, url: r.url ?? null }] : [],
  );

/** One search per product per day, shared by the price list and the better-deals list to save the free quota. */
export async function amazonSearch(p: Product, apiKey: string, fresh = false): Promise<AmazonHit[]> {
  if (!apiKey) throw new SourceError('Add your Canopy key in Settings');
  const key = `amz:search:${p.upc}`;
  if (!fresh) {
    const cached = db.kvGet<AmazonHit[]>(key);
    if (cached) return cached;
  }
  const used = db.kvGet<number>(monthKey()) ?? 0;
  if (used >= MONTHLY_CAP) throw new SourceError(`Amazon paused: ${MONTHLY_CAP} lookups used this month, back on the 1st`);
  const term = [p.brand && !tokens(p.name).includes(tokens(p.brand)[0] ?? '') ? p.brand : null, p.name].filter(Boolean).join(' ');
  const { status, body } = await fetchJson(`${API}?${qs({ searchTerm: term, domain: 'US', limit: 40 })}`, {
    headers: { 'API-KEY': apiKey },
    timeoutMs: 20000,
  });
  db.kvPut(monthKey(), used + 1, 40 * DAY);
  if (status === 401 || status === 403) throw new SourceError('Canopy rejected your key. Check it in Settings.');
  if (status === 402 || status === 429) throw new SourceError("This month's free Amazon lookups are used up");
  if (status !== 200) throw new SourceError(`Amazon search answered ${status}`);
  const hits = cleanHits(body?.data?.amazonProductSearchResults?.productResults?.results ?? []);
  db.kvPut(key, hits, DAY);
  return hits;
}

export async function amazonOffers(p: Product, apiKey: string, fresh = false): Promise<Offer[]> {
  return pickAmazon(p, await amazonSearch(p, apiKey, fresh));
}

export function pickAmazon(p: Product, hits: AmazonHit[]): Offer[] {
  const scored = hits
    .map((h) => ({ h, m: matchListing(p, h.title) }))
    // a flavor in nearly the same size isn't the same box; Amazon puts flavors after commas, so read the whole title
    .filter(({ h, m }) => isSameItem(m) && sameProduct(p, h.title.replace(/,/g, ' ')))
    .sort((a, b) => a.h.price - b.h.price);
  const best = scored[0];
  if (!best) return [];
  const q = best.m.quantity ? { ...best.m.quantity, text: `${+best.m.quantity.value.toFixed(2)} ${best.m.quantity.unit}` } : p.quantity;
  return [
    {
      retailer: 'Amazon',
      store: 'Online',
      price: best.h.price,
      regular_price: null,
      quantity: q,
      unit_price: unitPrice(best.h.price, q),
      url: best.h.url,
      in_stock: null,
      observed_at: new Date().toISOString(),
      kind: 'live',
      match: 'name',
      note: null,
      title: best.h.title,
    },
  ];
}

/** What the last search found, without spending a lookup. */
export const amazonCached = (upc: string) => db.kvGet<AmazonHit[]>(`amz:search:${upc}`);

export { MONTHLY_CAP as AMAZON_MONTHLY_CAP };

export function amazonLookupsUsed(): number {
  return db.kvGet<number>(monthKey()) ?? 0;
}
