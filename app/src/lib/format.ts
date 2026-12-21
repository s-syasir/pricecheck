import type { Offer, Quantity } from './api';

export const money = (n: number) => `$${n.toFixed(2)}`;

export function unitLabel(q: Quantity | null | undefined) {
  return q?.unit ?? 'unit';
}

export function perUnit(n: number, unit: string) {
  // sub-dollar unit prices read better in cents ("21.4¢/oz") than "$0.21/oz"
  return n < 1 ? `${(n * 100).toFixed(1)}¢/${unit}` : `$${n.toFixed(2)}/${unit}`;
}

export function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo ago`;
  return `${Math.floor(s / (86400 * 365))}y ago`;
}

const SMALL = new Set(['and', 'or', 'of', 'the', 'a', 'with', 'in', 'for']);

export function prettyName(name: string) {
  // catalogs ship names in ALL CAPS or all lowercase; normalize unless it already looks hand-cased
  if (name !== name.toUpperCase() && name !== name.toLowerCase()) return name;
  return name
    .toLowerCase()
    .split(/(\s+)/)
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('')
    .replace(/'S\b/g, "'s");
}

export type Mode = 'total' | 'unit';

export function rank(offers: Offer[], mode: Mode) {
  const key = (o: Offer) => (mode === 'unit' ? o.unit_price ?? Infinity : o.price);
  return [...offers].sort((a, b) => key(a) - key(b) || kindWeight(a) - kindWeight(b));
}

function kindWeight(o: Offer) {
  return o.kind === 'live' ? 0 : o.kind === 'ad' ? 1 : o.kind === 'manual' ? 2 : 3;
}

export function offerKey(o: Offer) {
  return `${o.kind}:${o.retailer}:${o.store ?? ''}:${o.price}`;
}
