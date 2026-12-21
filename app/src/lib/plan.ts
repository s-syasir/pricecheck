import { api, type Offer } from './api';
import { amazonCached } from './sources/amazon';
import type { ListItem } from './db';

export type Assignment = { item: ListItem; retailer: string; price: number; offer: Offer };
export type Plan = { stores: string[]; total: number; picks: Assignment[]; missing: ListItem[] };
/** keyed by UPC so a quantity change doesn't refetch */
export type ListPrices = Map<string, Map<string, Offer>>;

// dated web snapshots aren't a shelf you can walk to, so they don't plan a trip
const PLAN_SOURCES_SKIP = new Set(['reference']);
// a list of many items would burn the month's free Amazon lookups in one go; cached results still count
const PLAN_CACHE_ONLY = new Set(['amazon']);
const PARALLEL = 3;

/** Cheapest offer per retailer for each priced item, from the same cached sources the product screen uses. */
export async function priceList(upcs: string[], into: ListPrices, onProgress?: (done: number, total: number) => void): Promise<ListPrices> {
  const ids = (await api.sources()).filter((s) => s.enabled && !PLAN_SOURCES_SKIP.has(s.id)).map((s) => s.id);
  const todo = [...new Set(upcs)].filter((u) => !into.has(u));
  const out = into;
  let done = 0;
  const work = async (upc: string) => {
    const results = await Promise.all(
      ids.filter((id) => !PLAN_CACHE_ONLY.has(id) || amazonCached(upc)).map((id) => api.offers(id, upc).catch(() => null)),
    );
    const byStore = new Map<string, Offer>();
    for (const o of results.flatMap((r) => r?.offers ?? [])) {
      // similar items and suspected multi-packs aren't the thing on the list
      if (o.note) continue;
      const cur = byStore.get(o.retailer);
      if (!cur || o.price < cur.price) byStore.set(o.retailer, o);
    }
    out.set(upc, byStore);
    onProgress?.(++done, todo.length);
  };
  for (let i = 0; i < todo.length; i += PARALLEL) await Promise.all(todo.slice(i, i + PARALLEL).map(work));
  return out;
}

function planFor(stores: string[], items: ListItem[], prices: ListPrices): Plan {
  const picks: Assignment[] = [];
  const missing: ListItem[] = [];
  for (const item of items) {
    let best: Assignment | null = null;
    for (const s of stores) {
      const o = prices.get(item.upc ?? '')?.get(s);
      if (o && (!best || o.price < best.price)) best = { item, retailer: s, price: o.price, offer: o };
    }
    if (best) picks.push(best);
    else missing.push(item);
  }
  const total = picks.reduce((sum, p) => sum + p.price * p.item.qty, 0);
  return { stores, total, picks, missing };
}

// more items covered wins; at equal coverage the cheaper trip wins
const better = (a: Plan, b: Plan) => b.picks.length - a.picks.length || a.total - b.total;

/** Best one-store trip, the best two-store split when it's worth the second stop, and the every-store floor. */
export function planTrips(items: ListItem[], prices: ListPrices) {
  const priced = items.filter((i) => prices.get(i.upc ?? '')?.size);
  const stores = [...new Set(priced.flatMap((i) => [...prices.get(i.upc!)!.keys()]))];
  if (!stores.length) return null;
  const singles = stores.map((s) => planFor([s], priced, prices)).sort(better);
  const one = singles[0];
  let two: Plan | null = null;
  for (let i = 0; i < stores.length; i++)
    for (let j = i + 1; j < stores.length; j++) {
      const p = planFor([stores[i], stores[j]], priced, prices);
      // a plan that never uses one of its stores is really a one-store plan
      if (new Set(p.picks.map((x) => x.retailer)).size < 2) continue;
      if (!two || better(p, two) < 0) two = p;
    }
  // a second stop has to cover more of the list or save real money
  const worthIt = two && (two.picks.length > one.picks.length || one.total - two.total >= Math.max(2, one.total * 0.05));
  const floor = planFor(stores, priced, prices);
  return {
    one,
    two: worthIt ? two : null,
    floor: { ...floor, stores: [...new Set(floor.picks.map((p) => p.retailer))] },
    unpriced: items.filter((i) => !prices.get(i.upc ?? '')?.size),
  };
}
