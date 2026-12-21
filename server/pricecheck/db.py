import json
import sqlite3
import threading
from datetime import datetime, timedelta, timezone

from .config import settings
from .models import ManualPriceIn, Offer, Product
from .units import parse_quantity, unit_price

_lock = threading.Lock()
_conn: sqlite3.Connection | None = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS products (
    upc TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS manual_prices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    upc TEXT NOT NULL,
    retailer TEXT NOT NULL,
    store TEXT,
    price REAL NOT NULL,
    size_text TEXT,
    note TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS manual_prices_upc ON manual_prices(upc);
CREATE TABLE IF NOT EXISTS kv (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
"""


def conn() -> sqlite3.Connection:
    global _conn
    if _conn is None:
        _conn = sqlite3.connect(settings.db_path, check_same_thread=False)
        _conn.row_factory = sqlite3.Row
        _conn.executescript(SCHEMA)
    return _conn


def now() -> datetime:
    return datetime.now(timezone.utc)


def get_product(upc: str) -> Product | None:
    with _lock:
        row = conn().execute("SELECT data, fetched_at FROM products WHERE upc = ?", (upc,)).fetchone()
    if not row:
        return None
    if datetime.fromisoformat(row["fetched_at"]) < now() - timedelta(days=settings.product_ttl_days):
        return None
    return Product.model_validate_json(row["data"])


def put_product(p: Product) -> None:
    with _lock:
        conn().execute(
            "INSERT OR REPLACE INTO products (upc, data, fetched_at) VALUES (?, ?, ?)",
            (p.upc, p.model_dump_json(), now().isoformat()),
        )
        conn().commit()


def add_manual(m: ManualPriceIn) -> None:
    with _lock:
        conn().execute(
            "INSERT INTO manual_prices (upc, retailer, store, price, size_text, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (m.upc, m.retailer, m.store, m.price, m.size_text, m.note, now().isoformat()),
        )
        conn().commit()


def manual_offers(upc: str, fallback_size: str | None) -> list[Offer]:
    with _lock:
        rows = conn().execute(
            # newest entry per retailer+store wins
            """SELECT * FROM manual_prices m WHERE upc = ? AND id = (
                   SELECT MAX(id) FROM manual_prices WHERE upc = m.upc AND retailer = m.retailer
                   AND IFNULL(store, '') = IFNULL(m.store, ''))""",
            (upc,),
        ).fetchall()
    out = []
    for r in rows:
        qty = parse_quantity(r["size_text"] or fallback_size)
        out.append(
            Offer(
                retailer=r["retailer"],
                store=r["store"],
                price=r["price"],
                quantity=qty,
                unit_price=unit_price(r["price"], qty),
                observed_at=datetime.fromisoformat(r["created_at"]),
                kind="manual",
                note=r["note"],
            )
        )
    return out


def kv_get(k: str) -> dict | None:
    with _lock:
        row = conn().execute("SELECT v, expires_at FROM kv WHERE k = ?", (k,)).fetchone()
    if not row or datetime.fromisoformat(row["expires_at"]) < now():
        return None
    return json.loads(row["v"])


def kv_put(k: str, v: dict, ttl: timedelta) -> None:
    with _lock:
        conn().execute(
            "INSERT OR REPLACE INTO kv (k, v, expires_at) VALUES (?, ?, ?)",
            (k, json.dumps(v), (now() + ttl).isoformat()),
        )
        conn().commit()
