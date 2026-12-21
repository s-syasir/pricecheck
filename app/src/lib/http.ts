// Retailer endpoints are the ones their own mobile sites call, so look like that browser and carry no cookies.
const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

export class SourceError extends Error {}

type JsonOpts = { timeoutMs?: number; method?: string; body?: unknown; headers?: Record<string, string> };

/** One retry on a dropped connection or gateway error, since phone data in a store drops out a lot. */
export async function fetchJson(url: string, opts: JsonOpts = {}): Promise<{ status: number; body: any }> {
  try {
    const r = await fetchJsonOnce(url, opts);
    if (![502, 503, 504].includes(r.status)) return r;
  } catch {}
  await new Promise((r) => setTimeout(r, 600));
  return fetchJsonOnce(url, opts);
}

async function fetchJsonOnce(url: string, opts: JsonOpts): Promise<{ status: number; body: any }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 12000);
  try {
    const res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/json',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...opts.headers,
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'omit',
      signal: ctl.signal,
    });
    let body: any = null;
    try {
      body = await res.json();
    } catch {}
    return { status: res.status, body };
  } catch {
    throw new SourceError('Not reachable right now');
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchText(url: string, timeoutMs = 15000): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': BROWSER_UA }, credentials: 'omit', signal: ctl.signal });
    return await res.text();
  } catch {
    throw new SourceError('Not reachable right now');
  } finally {
    clearTimeout(timer);
  }
}

export const qs = (o: Record<string, string | number>) =>
  Object.entries(o)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export const decodeEntities = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&apos;/g, "'");
