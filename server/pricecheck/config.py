import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    db_path: str = os.environ.get("PRICECHECK_DB", "pricecheck.db")
    token: str | None = os.environ.get("PRICECHECK_TOKEN") or None
    kroger_id: str | None = os.environ.get("KROGER_CLIENT_ID") or None
    kroger_secret: str | None = os.environ.get("KROGER_CLIENT_SECRET") or None
    user_agent: str = "PriceCheck/0.1 (self-hosted)"
    product_ttl_days: int = 30


settings = Settings()
