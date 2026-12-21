import type { Quantity } from './api';

const G_PER_OZ = 28.349523125;
const ML_PER_FLOZ = 29.5735295625;

type Kind = Quantity['kind'];

// factor converts to the base unit of the kind: oz for weight, fl oz for volume, ct for count
const UNITS: Record<string, [Kind, number]> = {
  oz: ['weight', 1],
  ounce: ['weight', 1],
  ounces: ['weight', 1],
  lb: ['weight', 16],
  lbs: ['weight', 16],
  pound: ['weight', 16],
  pounds: ['weight', 16],
  g: ['weight', 1 / G_PER_OZ],
  gr: ['weight', 1 / G_PER_OZ],
  gram: ['weight', 1 / G_PER_OZ],
  grams: ['weight', 1 / G_PER_OZ],
  kg: ['weight', 1000 / G_PER_OZ],
  floz: ['volume', 1],
  'fl oz': ['volume', 1],
  'fl. oz': ['volume', 1],
  'fluid ounce': ['volume', 1],
  'fluid ounces': ['volume', 1],
  ml: ['volume', 1 / ML_PER_FLOZ],
  cl: ['volume', 10 / ML_PER_FLOZ],
  l: ['volume', 1000 / ML_PER_FLOZ],
  liter: ['volume', 1000 / ML_PER_FLOZ],
  liters: ['volume', 1000 / ML_PER_FLOZ],
  litre: ['volume', 1000 / ML_PER_FLOZ],
  qt: ['volume', 32],
  quart: ['volume', 32],
  pt: ['volume', 16],
  pint: ['volume', 16],
  gal: ['volume', 128],
  gallon: ['volume', 128],
  ct: ['count', 1],
  count: ['count', 1],
  pk: ['count', 1],
  pack: ['count', 1],
  ea: ['count', 1],
  each: ['count', 1],
  pcs: ['count', 1],
};

const BASE: Record<Kind, string> = { weight: 'oz', volume: 'fl oz', count: 'ct' };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const UNIT_ALT = Object.keys(UNITS)
  .sort((a, b) => b.length - a.length)
  .map(esc)
  .join('|');
const NUM = '(\\d+(?:[.,]\\d+)?)';
const MULTI = new RegExp(`${NUM}\\s*(?:x|×|\\*)\\s*${NUM}\\s*(${UNIT_ALT})\\b`, 'i');
const SINGLE = new RegExp(`${NUM}\\s*-?\\s*(${UNIT_ALT})(?![a-z])`, 'gi');
const PACK_PREFIX = new RegExp(`(\\d+)\\s*(?:-|\\s)?(?:pk|pack|ct|count)\\b[^\\d]{0,12}?${NUM}\\s*(${UNIT_ALT})\\b`, 'i');

const num = (s: string) => parseFloat(s.replace(',', '.'));
const round4 = (n: number) => Math.round(n * 10000) / 10000;

function unitOf(u: string): [Kind, number] | undefined {
  const key = u.toLowerCase().trim().replace(/\s+/g, ' ');
  return UNITS[key] ?? UNITS[key.replace(/[\s.]/g, '')];
}

/** Best-effort parse of package sizes like '24 oz', '2 x 18 oz', '12 pk 12 fl oz'. */
export function parseQuantity(text: string | null | undefined): Quantity | null {
  if (!text) return null;
  const t = text.replace(/fl\. oz/gi, 'fl oz');
  const make = (value: number, kind: Kind): Quantity => ({ value: round4(value), unit: BASE[kind], kind, text: text.trim() });

  for (const re of [MULTI, PACK_PREFIX]) {
    const m = t.match(re);
    if (m) {
      const u = unitOf(m[3]);
      if (u && u[0] !== 'count') return make(num(m[1]) * num(m[2]) * u[1], u[0]);
    }
  }

  // prefer weight/volume over a stray count ("12 ct, 1.5 oz" bars are still sold by weight)
  const found = [...t.matchAll(SINGLE)].flatMap((m) => {
    const u = unitOf(m[2]);
    return u ? [{ value: num(m[1]), kind: u[0], f: u[1] }] : [];
  });
  for (const want of ['weight', 'volume', 'count'] as Kind[]) {
    const hit = found.find((f) => f.kind === want && f.value > 0);
    if (hit) return make(hit.value * hit.f, hit.kind);
  }
  return null;
}

export function unitPrice(price: number | null, q: Quantity | null): number | null {
  if (price == null || !q || q.value <= 0) return null;
  return Math.round((price / q.value) * 100000) / 100000;
}

export function expandUpcE(e: string): string {
  const ns = e[0];
  const d = e.slice(1, 7);
  const check = e[7];
  const last = d[5];
  let body: string;
  if ('012'.includes(last)) body = d.slice(0, 2) + last + '0000' + d.slice(2, 5);
  else if (last === '3') body = d.slice(0, 3) + '00000' + d.slice(3, 5);
  else if (last === '4') body = d.slice(0, 4) + '00000' + d[4];
  else body = d.slice(0, 5) + '0000' + last;
  return ns + body + check;
}

export function normalizeUpc(code: string): string {
  let d = code.replace(/\D/g, '');
  // 8-digit codes starting 0/1 are UPC-E (EAN-8 starting 0/1 is effectively unused in the US)
  if (d.length === 8 && '01'.includes(d[0])) d = expandUpcE(d);
  // UPC-A is EAN-13 with a leading zero; everything is stored as 13 digits
  if (d.length === 12) d = '0' + d;
  return d;
}

export function upcCheckOk(code: string): boolean {
  const d = code.replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(d.length)) return false;
  const body = d.slice(0, -1).split('').reverse();
  const total = body.reduce((s, c, i) => s + Number(c) * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (total % 10)) % 10 === Number(d[d.length - 1]);
}
