import { recognizeText } from '@infinitered/react-native-mlkit-text-recognition';

import type { Product, Quantity } from './api';
import { search } from './catalog';
import { getSettings } from './store';
import { parseQuantity } from './units';

export type Reading = { query: string; size: Quantity | null; words: Set<string>; lines: string[] };

// label text that is never the product's name
const BOILERPLATE =
  /net\s*(wt|weight|contents?)|nutrition|ingredients|calories|serving|daily value|www\.|\.com|distributed|manufactured|made (in|with)|best (by|before)|gluten|kosher|sodium|protein|vitamin|per\s|\d+\s*%|^new!?$|see (back|side)|recycl/i;

const tokens = (s: string) => s.toLowerCase().match(/[a-z0-9']{3,}/g) ?? [];

/** On-device read of the box: the biggest text is almost always brand + product name. */
export async function readLabel(uri: string): Promise<Reading> {
  const res = await recognizeText(uri);
  const lines = res.blocks.flatMap((b) => b.lines).filter((l) => /[a-z]{2,}/i.test(l.text));
  const all = lines.map((l) => l.text);

  const sizeLine = all.find((t) => /net\s*(wt|weight|contents?)/i.test(t) && parseQuantity(t)) ?? all.find((t) => parseQuantity(t));
  const size = parseQuantity(sizeLine);

  const nameLines = lines
    .filter((l) => !BOILERPLATE.test(l.text) && l.text !== sizeLine && l.text.replace(/[^a-z]/gi, '').length >= 3)
    .sort((a, b) => b.frame.bottom - b.frame.top - (a.frame.bottom - a.frame.top));

  const picked: string[] = [];
  for (const l of nameLines) {
    for (const w of l.text.split(/\s+/)) {
      const clean = w.replace(/[^a-z0-9'&-]/gi, '');
      if (clean.length >= 2 && !picked.some((p) => p.toLowerCase() === clean.toLowerCase())) picked.push(clean);
    }
    if (picked.length >= 5) break;
  }
  return { query: picked.slice(0, 6).join(' '), size, words: new Set(tokens(all.join(' '))), lines: all };
}

/** Rank catalog hits by how much of their name/brand appears on the box, with a boost when the size agrees. */
export function rankCandidates(items: Product[], words: Set<string>, size: Quantity | null): Product[] {
  const score = (p: Product) => {
    const toks = tokens(`${p.brand ?? ''} ${p.name}`);
    const overlap = toks.length ? toks.filter((t) => words.has(t)).length / toks.length : 0;
    const q = p.quantity;
    const sizeHit = size && q && q.kind === size.kind && Math.abs(q.value - size.value) / size.value < 0.04 ? 1 : 0;
    return overlap + sizeHit;
  };
  return items
    .map((p, i) => ({ p, s: score(p), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.p);
}

export async function candidatesFor(r: Reading): Promise<Product[]> {
  if (!r.query) return [];
  let items = await search(r.query);
  // a stray word from the box can sink the whole query, so retry with just the largest text
  if (items.length < 3) {
    const short = r.query.split(' ').slice(0, 3).join(' ');
    if (short !== r.query) items = items.concat(await search(short));
  }
  return rankCandidates(items, r.words, r.size).slice(0, 8);
}

export type Identification = {
  brand: string | null;
  product: string;
  variant: string | null;
  size_text: string | null;
  search_query: string;
};

const SCHEMA = {
  type: 'object',
  properties: {
    brand: { type: ['string', 'null'] },
    product: { type: 'string' },
    variant: { type: ['string', 'null'] },
    size_text: { type: ['string', 'null'] },
    search_query: { type: 'string' },
  },
  required: ['brand', 'product', 'variant', 'size_text', 'search_query'],
};

const PROMPT = `Identify the retail grocery or household product in this photo.
Read the packaging. Return the brand, the product name, the variant or flavor, and the package size exactly as printed (for example "18 oz" or "52 fl oz").
search_query is what a shopper would type to find this exact product: brand plus product name plus variant, no size.
Use null for anything you cannot read.`;

export class OllamaError extends Error {}

export function ollamaBase(url: string) {
  const u = url.trim().replace(/\/+$/, '');
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : `http://${u}`;
}

async function ollamaFetch(path: string, init: RequestInit, timeoutMs: number) {
  const { ollamaUrl } = await getSettings();
  const base = ollamaBase(ollamaUrl);
  if (!base) throw new OllamaError('Add your AI server in Settings to use this');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(base + path, { ...init, signal: ctl.signal });
    if (!res.ok) throw new OllamaError(`AI server error ${res.status}`);
    return await res.json();
  } catch (e) {
    if (e instanceof OllamaError) throw e;
    throw new OllamaError("Can't reach your AI server. Is Tailscale on?");
  } finally {
    clearTimeout(timer);
  }
}

/** Second opinion from the vision model on the user's own AI server; only runs when they ask for it. */
export async function askOllama(base64Jpeg: string): Promise<Identification> {
  const { ollamaModel } = await getSettings();
  // first call after idle loads the model into memory, which can take a while
  const body = await ollamaFetch(
    '/api/chat',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaModel,
        stream: false,
        format: SCHEMA,
        options: { temperature: 0 },
        messages: [{ role: 'user', content: PROMPT, images: [base64Jpeg] }],
      }),
    },
    120_000,
  );
  try {
    return JSON.parse(body.message.content);
  } catch {
    throw new OllamaError("The AI server's answer didn't make sense. Try another photo.");
  }
}

export async function candidatesFromAi(id: Identification): Promise<Product[]> {
  const items = await search(id.search_query || [id.brand, id.product, id.variant].filter(Boolean).join(' '));
  const words = new Set(tokens([id.brand, id.product, id.variant].filter(Boolean).join(' ')));
  return rankCandidates(items, words, parseQuantity(id.size_text)).slice(0, 8);
}

export async function testOllama(): Promise<{ models: string[]; hasModel: boolean }> {
  const { ollamaModel } = await getSettings();
  const body = await ollamaFetch('/api/tags', {}, 8000);
  const models: string[] = (body.models ?? []).map((m: { name: string }) => m.name);
  const want = ollamaModel.includes(':') ? ollamaModel : `${ollamaModel}:latest`;
  return { models, hasModel: models.includes(want) };
}
