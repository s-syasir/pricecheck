import * as SQLite from 'expo-sqlite';

import type { Offer, Product } from './api';
import { parseQuantity, unitPrice } from './units';

const PRODUCT_TTL_MS = 30 * 86400_000;

let _db: SQLite.SQLiteDatabase | null = null;

function db() {
  if (!_db) {
    _db = SQLite.openDatabaseSync('pricecheck.db');
    _db.execSync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS products (upc TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS manual_prices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        upc TEXT NOT NULL,
        retailer TEXT NOT NULL,
        store TEXT,
        price REAL NOT NULL,
        size_text TEXT,
        note TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS manual_prices_upc ON manual_prices(upc);
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS watches (
        upc TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        image_url TEXT,
        best_price REAL,
        best_retailer TEXT,
        checked_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS list_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        upc TEXT,
        name TEXT NOT NULL,
        image_url TEXT,
        qty INTEGER NOT NULL DEFAULT 1,
        done INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
    `);
    // added after release; ALTER fails harmlessly once the column exists
    try {
      _db.execSync('ALTER TABLE watches ADD COLUMN alt_key TEXT');
    } catch {}
  }
  return _db;
}

export function getProduct(upc: string): Product | null {
  const row = db().getFirstSync<{ data: string; fetched_at: number }>(
    'SELECT data, fetched_at FROM products WHERE upc = ?',
    upc,
  );
  if (!row || row.fetched_at < Date.now() - PRODUCT_TTL_MS) return null;
  return JSON.parse(row.data);
}

export function putProduct(p: Product) {
  db().runSync('INSERT OR REPLACE INTO products (upc, data, fetched_at) VALUES (?, ?, ?)', p.upc, JSON.stringify(p), Date.now());
}

export type ManualIn = { upc: string; retailer: string; store?: string | null; price: number; size_text?: string | null; note?: string | null };

export function addManual(m: ManualIn) {
  db().runSync(
    'INSERT INTO manual_prices (upc, retailer, store, price, size_text, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    m.upc,
    m.retailer,
    m.store ?? null,
    m.price,
    m.size_text ?? null,
    m.note ?? null,
    Date.now(),
  );
}

type ManualRow = { retailer: string; store: string | null; price: number; size_text: string | null; note: string | null; created_at: number };

export function manualOffers(upc: string, fallbackSize: string | null): Offer[] {
  const rows = db().getAllSync<ManualRow>(
    // newest entry per retailer+store wins
    `SELECT * FROM manual_prices m WHERE upc = ? AND id = (
       SELECT MAX(id) FROM manual_prices WHERE upc = m.upc AND retailer = m.retailer
       AND IFNULL(store, '') = IFNULL(m.store, ''))`,
    upc,
  );
  return rows.map((r) => {
    const q = parseQuantity(r.size_text ?? fallbackSize);
    return {
      retailer: r.retailer,
      store: r.store,
      price: r.price,
      regular_price: null,
      quantity: q,
      unit_price: unitPrice(r.price, q),
      url: null,
      in_stock: null,
      observed_at: new Date(r.created_at).toISOString(),
      kind: 'manual',
      match: 'upc',
      note: r.note,
    };
  });
}

export function kvGet<T>(k: string): T | null {
  const row = db().getFirstSync<{ v: string; expires_at: number }>('SELECT v, expires_at FROM kv WHERE k = ?', k);
  if (!row || row.expires_at < Date.now()) return null;
  return JSON.parse(row.v);
}

export function kvPut(k: string, v: unknown, ttlMs: number) {
  db().runSync('INSERT OR REPLACE INTO kv (k, v, expires_at) VALUES (?, ?, ?)', k, JSON.stringify(v), Date.now() + ttlMs);
}

export type Watch = {
  upc: string;
  name: string;
  image_url: string | null;
  best_price: number | null;
  best_retailer: string | null;
  checked_at: number | null;
  created_at: number;
  /** the bigger-size deal last alerted on, so it alerts once */
  alt_key: string | null;
};

export function listWatches(): Watch[] {
  return db().getAllSync<Watch>('SELECT * FROM watches ORDER BY created_at DESC');
}

export function isWatched(upc: string): boolean {
  return !!db().getFirstSync('SELECT 1 FROM watches WHERE upc = ?', upc);
}

export function setWatchAlt(upc: string, key: string | null) {
  db().runSync('UPDATE watches SET alt_key = ? WHERE upc = ?', key, upc);
}

export function addWatch(w: Pick<Watch, 'upc' | 'name' | 'image_url' | 'best_price' | 'best_retailer'> & { alt_key?: string | null }) {
  db().runSync(
    'INSERT OR REPLACE INTO watches (upc, name, image_url, best_price, best_retailer, checked_at, created_at, alt_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    w.upc,
    w.name,
    w.image_url,
    w.best_price,
    w.best_retailer,
    Date.now(),
    Date.now(),
    w.alt_key ?? null,
  );
}

export function removeWatch(upc: string) {
  db().runSync('DELETE FROM watches WHERE upc = ?', upc);
}

export function updateWatch(upc: string, best_price: number | null, best_retailer: string | null) {
  db().runSync(
    'UPDATE watches SET best_price = ?, best_retailer = ?, checked_at = ? WHERE upc = ?',
    best_price,
    best_retailer,
    Date.now(),
    upc,
  );
}

export type ListItem = { id: number; upc: string | null; name: string; image_url: string | null; qty: number; done: number; created_at: number };

export function listItems(): ListItem[] {
  return db().getAllSync<ListItem>('SELECT * FROM list_items ORDER BY done, created_at DESC');
}

export function listCount(): number {
  return db().getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM list_items WHERE done = 0')?.n ?? 0;
}

export function onList(upc: string): boolean {
  return !!db().getFirstSync('SELECT 1 FROM list_items WHERE upc = ? AND done = 0', upc);
}

export function addListItem(i: { upc?: string | null; name: string; image_url?: string | null }) {
  if (i.upc) {
    const r = db().runSync('UPDATE list_items SET qty = qty + 1, done = 0 WHERE upc = ?', i.upc);
    if (r.changes) return;
  }
  db().runSync(
    'INSERT INTO list_items (upc, name, image_url, qty, done, created_at) VALUES (?, ?, ?, 1, 0, ?)',
    i.upc ?? null,
    i.name,
    i.image_url ?? null,
    Date.now(),
  );
}

export function linkListItem(id: number, p: { upc: string; name: string; image_url: string | null }) {
  db().runSync('UPDATE list_items SET upc = ?, name = ?, image_url = ? WHERE id = ?', p.upc, p.name, p.image_url, id);
}

export function setListQty(id: number, qty: number) {
  if (qty < 1) db().runSync('DELETE FROM list_items WHERE id = ?', id);
  else db().runSync('UPDATE list_items SET qty = ? WHERE id = ?', qty, id);
}

export function setListDone(id: number, done: boolean) {
  db().runSync('UPDATE list_items SET done = ? WHERE id = ?', done ? 1 : 0, id);
}

export function removeListItem(id: number) {
  db().runSync('DELETE FROM list_items WHERE id = ?', id);
}

export function clearDoneItems() {
  db().runSync('DELETE FROM list_items WHERE done = 1');
}

export function removeFromList(upc: string) {
  db().runSync('DELETE FROM list_items WHERE upc = ?', upc);
}

/** Every product this phone has looked up, for matching receipt lines. */
export function knownProducts(): Product[] {
  return db()
    .getAllSync<{ data: string }>('SELECT data FROM products ORDER BY fetched_at DESC LIMIT 2000')
    .map((r) => JSON.parse(r.data));
}

export function markBought(upcs: string[]) {
  for (const u of upcs) db().runSync('UPDATE list_items SET done = 1 WHERE upc = ?', u);
}
