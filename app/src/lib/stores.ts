import type { Offer } from './api';
import * as db from './db';
import type { Settings } from './store';

const DEFAULT_STORES = [
  'Costco',
  'Walmart',
  'Target',
  'Fred Meyer',
  'QFC',
  'Safeway',
  'Albertsons',
  'Whole Foods',
  'Grocery Outlet',
  'WinCo',
  "Trader Joe's",
  'Sprouts',
  "Sam's Club",
  'Aldi',
  'CVS',
  'Walgreens',
  'Amazon',
];
const SEEN_KEY = 'stores:seen';
const YEAR = 365 * 86400_000;

/** Stores worth offering in Settings: the usual ones plus any a source has actually reported near you. */
export function storeChoices(): string[] {
  const seen = db.kvGet<string[]>(SEEN_KEY) ?? [];
  return [...DEFAULT_STORES, ...seen.filter((s) => !DEFAULT_STORES.includes(s)).sort()];
}

export function rememberStores(offers: Offer[]) {
  const seen = new Set(db.kvGet<string[]>(SEEN_KEY) ?? []);
  const before = seen.size;
  for (const o of offers) if (o.kind !== 'manual' && o.kind !== 'reference') seen.add(o.retailer);
  if (seen.size !== before) db.kvPut(SEEN_KEY, [...seen].slice(-60), YEAR);
}

/** Your own prices always count; everything else must be a store you shop at, close enough when the distance is known. */
export function allowed(o: Offer, s: Pick<Settings, 'myStores' | 'maxMiles'>): boolean {
  if (o.kind === 'manual') return true;
  if (s.myStores.length && !s.myStores.includes(o.retailer)) return false;
  if (s.maxMiles > 0 && o.distance_mi != null && o.distance_mi > s.maxMiles) return false;
  return true;
}
