import * as db from './db';
import { fetchJson, SourceError } from './http';

const YEAR = 365 * 86400_000;

export type LatLng = { lat: number; lng: number };

export async function zipToLatLng(zip: string): Promise<LatLng> {
  const cached = db.kvGet<LatLng>(`geo:${zip}`);
  if (cached) return cached;
  const { status, body } = await fetchJson(`https://api.zippopotam.us/us/${zip}`);
  const place = body?.places?.[0];
  if (status !== 200 || !place) throw new SourceError(`ZIP ${zip} not found`);
  const out = { lat: Number(place.latitude), lng: Number(place.longitude) };
  db.kvPut(`geo:${zip}`, out, YEAR);
  return out;
}

export function miles(a: LatLng, b: LatLng) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 7917.5 * Math.asin(Math.sqrt(h));
}
