import type { Product, Quantity } from './api';
import { parseQuantity } from './units';

const STOP = new Set([
  'the', 'and', 'or', 'of', 'with', 'a', 'an', 'in', 'for', 'by', 'to',
  'oz', 'fl', 'lb', 'lbs', 'g', 'kg', 'ml', 'l', 'ct', 'count', 'pack', 'pk', 'ea', 'each',
  'size', 'family', 'value', 'new', 'original',
]);

export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/&#?\w+;/g, ' ')
    .replace(/'s\b/g, 's')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+(\.\d+)?$/.test(w));
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');

export function sameSize(a: Quantity | null, b: Quantity | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return Math.abs(a.value - b.value) / Math.max(a.value, b.value) < 0.04;
}

export type Match = { score: number; brandOk: boolean; sizeOk: boolean; quantity: Quantity | null };

/** How well a retailer's listing title describes this product. score is the share of the product's words found. */
export function matchListing(p: Product, title: string, brand?: string | null): Match {
  const want = new Set(tokens(`${p.name}`));
  const have = new Set(tokens(`${brand ?? ''} ${title}`));
  let hit = 0;
  for (const w of want) if (have.has(w) || [...have].some((h) => h.length > 3 && (h.startsWith(w) || w.startsWith(h)))) hit++;
  const brandOk = !p.brand || squash(`${brand ?? ''}${title}`).includes(squash(p.brand).slice(0, 6));
  const quantity = parseQuantity(title);
  return { score: want.size ? hit / want.size : 0, brandOk, sizeOk: sameSize(p.quantity, quantity), quantity };
}

/** Same product: brand, most words and the size all line up. Anything less is shown as a similar item. */
export const isSameItem = (m: Match) => m.brandOk && m.sizeOk && m.score >= 0.6;

/** Short queries for retailer searches that require every word: name words without the brand, plus brand + first word. */
export function shortQueries(p: Product): { name2: string; brand1: string; brand2: string } {
  const brandWords = new Set(tokens(p.brand ?? ''));
  const words = tokens(p.name).filter((w) => !brandWords.has(w));
  const brand = tokens(p.brand ?? '')[0] ?? '';
  return {
    name2: words.slice(0, 2).join(' '),
    brand1: [brand, words[0]].filter(Boolean).join(' '),
    brand2: [brand, ...words.slice(0, 2)].filter(Boolean).join(' '),
  };
}

// words retailers add to any listing; anything else beyond the product's own words is a flavor or variant
const GENERIC = new Set(['breakfast', 'cereal', 'giant', 'mega', 'large', 'jumbo', 'box', 'bag', 'classic', 'organic', 'homegrown', 'made', 'real', 'cold', 'kids', 'cereals', 'grocery']);

/** Same product in another size: the listing's name part adds no words beyond the product's own (variants add "chocolate"). */
export function sameProduct(p: Product, title: string, brand: string | null = null) {
  const core = title.split(/ - |,/)[0];
  // collapse doubled letters so Kellogs and Kelloggs count as the same word
  const norm = (w: string) => w.replace(/(.)\1+/g, '$1');
  const own = new Set([...tokens(p.name), ...tokens(p.brand ?? ''), ...tokens(brand ?? '')].map(norm));
  const extra = tokens(core)
    .map(norm)
    .filter((w) => !own.has(w) && !GENERIC.has(w) && ![...own].some((o) => o.length > 3 && (o.startsWith(w) || w.startsWith(o))));
  return extra.length === 0;
}
