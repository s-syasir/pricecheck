import { recognizeText } from '@infinitered/react-native-mlkit-text-recognition';

import type { Product } from './api';
import { knownRetailer, lookup } from './catalog';
import { knownProducts } from './db';
import { tokens } from './match';
import { normalizeUpc, upcCheckOk } from './units';

export type ReceiptLine = { id: number; text: string; price: number; code: string | null; product: Product | null; include: boolean };
export type Receipt = { retailer: string | null; lines: ReceiptLine[] };

type Box = { text: string; top: number; bottom: number; left: number };

// totals, tenders and footers carry prices too but aren't things you bought
const NOT_ITEM =
  /sub\s*-?total|^total|\btotal\b|\btax\b|balance|change\s*due|^change|\bcash\b|visa|master\s*card|\bdebit\b|\bcredit\b|amex|discover|tend(er|ered)|payment|\bauth|approv|items?\s*sold|you saved|savings total|total savings|points|refund|bal due|amount|\bebt\b|card\s*#|acct|ref\s*#|tip\b|gift\s*card|rewards/i;
const DISCOUNT = /coupon|discount|savings|instant sav|member sav|promo|\boff\b|markdown|price ?cut/i;
const PRICE_END = /(-?)\$?\s?(\d{1,4}[.,]\d{2})\s*(-?)\s*[A-Z*]{0,2}\s*$/i;

/** Receipt photos come back as scattered text blocks; rebuild rows by lining up their vertical centers. */
function rows(boxes: Box[]): string[] {
  const sorted = [...boxes].sort((a, b) => a.top + a.bottom - (b.top + b.bottom));
  const out: Box[][] = [];
  for (const b of sorted) {
    const cy = (b.top + b.bottom) / 2;
    const h = b.bottom - b.top;
    const row = out[out.length - 1];
    if (row) {
      const r = row[0];
      if (Math.abs(cy - (r.top + r.bottom) / 2) < Math.max(h, r.bottom - r.top) * 0.55) {
        row.push(b);
        continue;
      }
    }
    out.push([b]);
  }
  return out.map((r) =>
    r
      .sort((a, b) => a.left - b.left)
      .map((b) => b.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/** Walmart and others print the barcode on each line, sometimes without its check digit. */
function codeIn(text: string): string | null {
  for (const m of text.match(/\b\d{11,13}\b/g) ?? []) {
    // produce PLU codes get zero-padded to barcode length
    if (/^0{6,}/.test(m)) continue;
    if ((m.length === 12 || m.length === 13) && upcCheckOk(m)) return normalizeUpc(m);
    const body = m.length === 13 ? m.slice(1) : m;
    if (body.length === 11 || body.length === 12) {
      const b = body.slice(-11);
      const digits = b.split('').reverse();
      const sum = digits.reduce((s, c, i) => s + Number(c) * (i % 2 === 0 ? 3 : 1), 0);
      const full = b + ((10 - (sum % 10)) % 10);
      if (upcCheckOk(full)) return normalizeUpc(full);
    }
  }
  return null;
}

function cleanName(text: string) {
  return text
    .replace(/\b\d{5,}\b/g, ' ')
    .replace(/^[A-Z]?\s*\d{1,4}\s+/, '')
    .replace(/\s+[A-Z]{1,2}$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// receipts squeeze names into abbreviations like KLGS FRSTD FLKS, which still keep the word's letters in order
function abbrevOf(short: string, word: string) {
  if (short[0] !== word[0] || short.length > word.length) return false;
  let i = 0;
  for (const c of word) if (c === short[i]) i++;
  return i === short.length;
}

function matchScore(line: string, p: Product) {
  // pack sizes like 12PK say nothing about which product it is
  const want = tokens(line).filter((w) => /^[a-z]+$/.test(w));
  if (!want.length) return 0;
  const have = tokens(`${p.brand ?? ''} ${p.name}`);
  const hit = want.filter((w) => have.some((h) => h === w || abbrevOf(w, h))).length;
  if (hit < Math.min(2, want.length)) return 0;
  // when several products fit, the one with fewest unexplained words wins
  return hit / want.length + 0.3 * (hit / Math.max(have.length, 1));
}

/** Best product this phone already knows for a receipt line. */
export function matchKnown(line: string, products: Product[]): Product | null {
  let best: { p: Product; s: number } | null = null;
  for (const p of products) {
    const s = matchScore(line, p);
    if (s >= 0.6 && (!best || s > best.s)) best = { p, s };
  }
  return best?.p ?? null;
}

export function parseRows(texts: string[]): Receipt {
  const retailer = texts.slice(0, 10).map(knownRetailer).find(Boolean) ?? null;
  const lines: ReceiptLine[] = [];
  let id = 0;
  let pendingEach: number | null = null;
  for (const raw of texts) {
    // weighed produce detail; the line it belongs to already has the total
    if (/\d\s*(lb|kg)\b.*@/i.test(raw)) continue;
    // "2 @ 1.99": save the per-item price, whether the item line came just before or comes next
    const at = raw.match(/^\s*(\d+)\s*(?:@|at|for)\s*\$?(\d+[.,]\d{2})/i);
    if (at) {
      const n = +at[1];
      const each = parseFloat(at[2].replace(',', '.'));
      const last = lines[lines.length - 1];
      if (last && n > 1 && Math.abs(last.price - n * each) < 0.02) last.price = each;
      else pendingEach = each;
      continue;
    }
    const m = raw.match(PRICE_END);
    if (!m) continue;
    const before = raw.slice(0, m.index).trim();
    if (NOT_ITEM.test(before)) continue;
    const value = parseFloat(m[2].replace(',', '.'));
    const negative = m[1] === '-' || m[3] === '-';
    const prev = lines[lines.length - 1];
    if ((negative || DISCOUNT.test(before)) && prev) {
      // a coupon line applies to the item printed just above it
      prev.price = Math.max(0.01, Math.round((prev.price - value) * 100) / 100);
      continue;
    }
    const name = cleanName(before);
    if (name.replace(/[^a-z]/gi, '').length < 3 || !value) continue;
    lines.push({ id: id++, text: name, price: pendingEach ?? value, code: codeIn(before), product: null, include: false });
    pendingEach = null;
  }
  return { retailer, lines };
}

/** On-device read of a receipt photo, with each line matched to a product by printed barcode or by name. */
export async function readReceipt(uri: string): Promise<Receipt> {
  const res = await recognizeText(uri);
  const boxes = res.blocks.flatMap((b) => b.lines).map((l) => ({ text: l.text, top: l.frame.top, bottom: l.frame.bottom, left: l.frame.left }));
  const r = parseRows(rows(boxes));
  const known = knownProducts();
  await Promise.all(
    r.lines.map(async (l) => {
      if (l.code) l.product = await lookup(l.code).catch(() => null);
      l.product ??= matchKnown(l.text, known);
      l.include = !!l.product;
    }),
  );
  return r;
}
