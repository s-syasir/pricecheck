import type { Product } from './api';

// lets a screen open search to choose a product and get the answer back without routing params
let pending: ((p: Product) => void) | null = null;

export function requestPick(cb: (p: Product) => void) {
  pending = cb;
}

export function deliverPick(p: Product): boolean {
  const cb = pending;
  pending = null;
  cb?.(p);
  return !!cb;
}

export function cancelPick() {
  pending = null;
}
