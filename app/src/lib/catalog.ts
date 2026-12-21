import type { Offer, Product } from './api';
import * as db from './db';
import { normalizeUpc, parseQuantity, unitPrice } from './units';

const OFF_PRODUCT = 'https://world.openfoodfacts.org/api/v2/product/';
const OFF_SEARCH = 'https://search.openfoodfacts.org/search';
const OFF_LEGACY_SEARCH = 'https://world.openfoodfacts.org/cgi/search.pl';
const UPCDB = 'https://api.upcitemdb.com/prod/trial';
const OFF_FIELDS = 'code,product_name,product_name_en,brands,quantity,image_front_url,image_url';
const UA = 'PriceCheck/0.2 (personal app)';
const DAY = 86400_000;
const REFERENCE_MAX_AGE_DAYS = 365;

export class NetError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RETRY_STATUS = new Set([502, 503, 504]);

// these catalogs are volunteer-run and blip often, so a dropped request or gateway error gets one more try
async function getJson(url: string, timeoutMs = 12000): Promise<{ status: number; body: any }> {
  try {
    const r = await getJsonOnce(url, timeoutMs);
    if (!RETRY_STATUS.has(r.status)) return r;
  } catch {}
  await sleep(600);
  return getJsonOnce(url, timeoutMs);
}

async function getJsonOnce(url: string, timeoutMs: number): Promise<{ status: number; body: any }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: ctl.signal });
    let body: any = null;
    try {
      body = await res.json();
    } catch {}
    return { status: res.status, body };
  } catch {
    throw new NetError("Can't reach the product catalog. Check your connection.");
  } finally {
    clearTimeout(timer);
  }
}

const qs = (o: Record<string, string | number>) =>
  Object.entries(o)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

function cleanBrand(b: unknown): string | null {
  let s = Array.isArray(b) ? b[0] : b;
  if (!s || typeof s !== 'string') return null;
  s = s.split(',')[0].trim();
  // OFF tags are slugs like "xx:kellogg-s"
  if (s.includes(':')) s = s.split(':').slice(1).join(':').replace(/-s\b/g, "'s").replace(/-/g, ' ');
  const out = s
    .split(/\s+/)
    .filter(Boolean)
    .map((w: string) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
  return out || null;
}

// collapses spelling variants like Kellogs / Kellogg's / KELLOGGS
const brandKey = (b: string) => b.toLowerCase().replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');

function fromOff(h: any, upc: string): Product | null {
  const name = (h.product_name_en || h.product_name || '').trim();
  if (!name) return null;
  const size = h.quantity || null;
  return {
    upc,
    name,
    brand: cleanBrand(h.brands),
    size_text: size,
    quantity: parseQuantity(size),
    image_url: h.image_front_url || h.image_url || null,
    sources: ['openfoodfacts'],
  };
}

function fromUpcdb(item: any): Product | null {
  if (!item?.title) return null;
  const size = parseQuantity(item.size) ? item.size : null;
  let q = parseQuantity(size);
  if (!q) {
    // size only appears inside the title here, so label it compactly instead of repeating the title
    const fromTitle = parseQuantity(item.title);
    if (fromTitle) q = { ...fromTitle, text: `${+fromTitle.value.toFixed(2)} ${fromTitle.unit}` };
  }
  return {
    upc: normalizeUpc(item.ean || item.upc || ''),
    name: String(item.title).trim(),
    brand: !item.brand || String(item.brand).toLowerCase() === 'generic' ? null : item.brand,
    size_text: q?.text ?? null,
    quantity: q,
    image_url: item.images?.[0] ?? null,
    sources: ['upcitemdb'],
  };
}

// same database software, separate catalogs for non-food, cosmetics and pet food
const OFF_SISTERS = ['https://world.openproductsfacts.org', 'https://world.openbeautyfacts.org', 'https://world.openpetfoodfacts.org'];

async function offAt(base: string, upc: string): Promise<Product | null> {
  const { status, body } = await getJson(`${base}/api/v2/product/${upc}.json?fields=${OFF_FIELDS}`, 8000);
  if (status !== 200 || body?.status !== 1) return null;
  return fromOff(body.product, upc);
}

async function off(upc: string): Promise<Product | null> {
  const { status, body } = await getJson(`${OFF_PRODUCT}${upc}.json?fields=${OFF_FIELDS}`);
  if (status !== 200 || body?.status !== 1) return null;
  return fromOff(body.product, upc);
}

async function offSisters(upc: string): Promise<Product | null> {
  const found = await Promise.all(OFF_SISTERS.map((b) => offAt(b, upc).catch(() => null)));
  return found.find(Boolean) ?? null;
}

const upcdbCode = (upc: string) => upc.replace(/^0(?=\d{12}$)/, '');

async function upcdbRaw(upc: string): Promise<any | null> {
  const cached = db.kvGet<any>(`upcdb:${upc}`);
  if (cached !== null) return cached.title ? cached : null;
  const { status, body } = await getJson(`${UPCDB}/lookup?upc=${upcdbCode(upc)}`);
  // 429 means the free daily quota is spent; don't cache that as "unknown"
  if (status === 429 || body?.code === 'TOO_FAST') return null;
  const item = (status === 200 && body?.items?.[0]) || {};
  db.kvPut(`upcdb:${upc}`, item, 3 * DAY);
  return item.title ? item : null;
}

function merge(a: Product | null, b: Product | null): Product | null {
  if (!a) return b;
  if (!b) return a;
  return {
    ...a,
    brand: a.brand ?? b.brand,
    size_text: a.size_text ?? b.size_text,
    quantity: a.quantity ?? b.quantity,
    image_url: a.image_url ?? b.image_url,
    sources: [...a.sources, ...b.sources],
  };
}

export async function lookup(upc: string): Promise<Product | null> {
  const cached = db.getProduct(upc);
  if (cached) return cached;
  // each catalog can be down on its own; only give up on the network when all of them were
  let down = 0;
  let p = await off(upc).catch(() => (down++, null));
  if (!p) p = await offSisters(upc);
  // OFF often lacks US sizes and non-food entirely; UPCitemdb fills both
  if (!p || !p.quantity || !p.image_url) {
    const u = fromUpcdb(await upcdbRaw(upc).catch(() => (down++, null)));
    p = merge(p, u ? { ...u, upc } : null);
  }
  if (!p && down === 2) throw new NetError("Can't reach the product catalog. Check your connection.");
  if (p) {
    // a search may already have settled this maker's spelling (Kellogs -> Kellogg's)
    const known = db.kvGet<string>(`brand:${companyPrefix(upc)}`);
    if (known && (!p.brand || brandKey(p.brand) === brandKey(known))) p = { ...p, brand: known };
    db.putProduct(p);
  }
  return p;
}

const isNorthAmerican = (code: string) => code.length === 12 || (code.length === 13 && code.startsWith('0'));

const fromOffHits = (hits: any[]): Product[] =>
  hits.flatMap((h: any) => {
    const code = h.code ?? '';
    if (!isNorthAmerican(code)) return [];
    const p = fromOff(h, normalizeUpc(code));
    return p ? [p] : [];
  });

// OFF's newer search server stalls now and then; the older one on the main site is slower but steadier
async function searchOff(q: string): Promise<Product[]> {
  try {
    // the fallback below is the retry here
    const { status, body } = await getJsonOnce(`${OFF_SEARCH}?${qs({ q, page_size: 60, sort_by: '-popularity_key', fields: OFF_FIELDS })}`, 7000);
    if (status === 200 && Array.isArray(body?.hits)) return fromOffHits(body.hits);
  } catch {}
  const { status, body } = await getJson(
    `${OFF_LEGACY_SEARCH}?${qs({ search_terms: q, json: 1, page_size: 60, sort_by: 'unique_scans_n', fields: OFF_FIELDS })}`,
    15000,
  );
  if (status !== 200 || !Array.isArray(body?.products)) throw new NetError("Can't reach the product catalog. Check your connection.");
  return fromOffHits(body.products);
}

async function searchUpcdb(q: string): Promise<Product[]> {
  const { status, body } = await getJson(`${UPCDB}/search?${qs({ s: q, match_mode: 0, type: 'product' })}`);
  if (status !== 200 || !Array.isArray(body?.items)) return [];
  return body.items.flatMap((item: any) => {
    const p = fromUpcdb(item);
    if (!p || !p.upc) return [];
    // search results carry the same offers a lookup would, so save the quota
    db.kvPut(`upcdb:${p.upc}`, item, 3 * DAY);
    return [p];
  });
}

export async function search(q: string, limit = 20): Promise<Product[]> {
  const key = `search:${q.toLowerCase().trim()}`;
  const cached = db.kvGet<Product[]>(key);
  if (cached) return cached;

  let items: Product[] = [];
  let offFailed: Error | null = null;
  try {
    items = await searchOff(q);
  } catch (e) {
    offFailed = e as Error;
  }
  // OFF is food-only and its non-food stubs lack sizes; UPCitemdb's free tier is tight, so only when OFF comes up thin
  if (items.filter((p) => p.quantity).length < 5) {
    try {
      items = items.concat(await searchUpcdb(q));
    } catch {}
  }
  if (offFailed && !items.length) throw offFailed;
  // the same barcode from both catalogs: keep OFF's entry but take UPCitemdb's brand/size/photo where OFF is blank
  const byUpc = new Map<string, Product>();
  for (const p of items) byUpc.set(p.upc, merge(byUpc.get(p.upc) ?? null, p)!);
  const merged = [...byUpc.values()];
  fillBrands(merged);
  for (const p of merged) if (p.brand) db.kvPut(`brand:${companyPrefix(p.upc)}`, p.brand, 90 * DAY);
  const seen = new Set<string>();
  const unique = merged.filter((p) => {
    const k = `${brandKey(p.brand ?? '')}|${p.name.toLowerCase()}|${(p.size_text ?? '').toLowerCase().replace(/\s/g, '')}`;
    const dupe = seen.has(k);
    seen.add(k);
    return !dupe;
  });
  // stable sort keeps popularity order within each tier
  unique.sort((a, b) => sizeTier(a) - sizeTier(b) || Number(!a.image_url) - Number(!b.image_url));
  const out = unique.slice(0, limit);
  // a partial answer from a hiccup shouldn't stick around for a day
  if (!offFailed) db.kvPut(key, out, DAY);
  return out;
}

const companyPrefix = (upc: string) => upc.padStart(13, '0').slice(1, 7);

/** Products from one GS1 company prefix share a maker, so borrow the majority brand for blank or misspelled ones. */
function fillBrands(items: Product[]) {
  const groups = new Map<string, Map<string, number>>();
  for (const p of items) {
    if (!p.brand) continue;
    const g = groups.get(companyPrefix(p.upc)) ?? new Map<string, number>();
    g.set(p.brand, (g.get(p.brand) ?? 0) + 1);
    groups.set(companyPrefix(p.upc), g);
  }
  for (const p of items) {
    const g = groups.get(companyPrefix(p.upc));
    if (!g) continue;
    const best = [...g.entries()].sort((a, b) => b[1] - a[1])[0][0];
    if (!p.brand || brandKey(p.brand) === brandKey(best)) p.brand = best;
  }
}

function sizeTier(p: Product) {
  if (!p.quantity) return 2;
  // OFF often records the serving (30 g) instead of the package
  if (p.quantity.kind === 'weight' && p.quantity.value < 1.5) return 1;
  return 0;
}

const RETAILER_ALIASES: [RegExp, string][] = [
  [/wal-?mart/i, 'Walmart'],
  [/^target/i, 'Target'],
  [/amazon/i, 'Amazon'],
  [/costco/i, 'Costco'],
  [/sam'?s ?club/i, "Sam's Club"],
  [/kroger/i, 'Kroger'],
  [/fred ?meyer/i, 'Fred Meyer'],
  [/safeway/i, 'Safeway'],
  [/albertsons/i, 'Albertsons'],
  [/\bqfc\b/i, 'QFC'],
  [/ebay/i, 'eBay'],
  [/instacart/i, 'Instacart'],
  [/^cvs/i, 'CVS'],
  [/walgreens/i, 'Walgreens'],
  [/whole ?foods/i, 'Whole Foods'],
  [/grocery ?outlet/i, 'Grocery Outlet'],
  [/trader ?joe/i, "Trader Joe's"],
  [/winco/i, 'WinCo'],
  [/sprouts/i, 'Sprouts'],
];

/** The retailer a bit of text names, or null when it names none we know. */
export function knownRetailer(text: string): string | null {
  for (const [re, label] of RETAILER_ALIASES) if (re.test(text)) return label;
  return null;
}

export function canonicalRetailer(name: string): string {
  for (const [re, label] of RETAILER_ALIASES) if (re.test(name)) return label;
  return name.trim().replace(/\.com$/i, '');
}

/** UPCitemdb's merchant snapshots: useful hints, but dated, so flagged as 'reference'. */
export async function referenceOffers(p: Product, fresh = false): Promise<Offer[]> {
  if (fresh) db.kvPut(`upcdb:${p.upc}`, null, -1);
  const item = await upcdbRaw(p.upc);
  const cutoff = Date.now() - REFERENCE_MAX_AGE_DAYS * DAY;
  const out: Offer[] = [];
  for (const o of item?.offers ?? []) {
    const price = Number(o.price);
    if (!price || !o.updated_t || o.updated_t * 1000 < cutoff) continue;
    out.push({
      retailer: canonicalRetailer(o.merchant || 'Unknown'),
      store: null,
      price,
      regular_price: null,
      quantity: p.quantity,
      unit_price: unitPrice(price, p.quantity),
      url: o.link || null,
      in_stock: o.availability ? String(o.availability).toLowerCase().startsWith('in') : null,
      observed_at: new Date(o.updated_t * 1000).toISOString(),
      kind: 'reference',
      match: 'upc',
      note: null,
    });
  }
  return flagBundles(out);
}

/** Marketplace listings often sell a case under the single-item UPC; flag prices far above the rest. */
export function flagBundles(offers: Offer[]): Offer[] {
  const prices = offers.map((o) => o.price).sort((a, b) => a - b);
  if (prices.length < 2) return offers;
  const mid = prices.length >> 1;
  const median = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  for (const o of offers) {
    if (o.price > 2.5 * median) {
      o.note = 'Likely a multi-pack';
      o.unit_price = null;
    }
  }
  return offers;
}
