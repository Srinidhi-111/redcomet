"""Saves data in Supabase. Without a .env file, everything stays in memory."""
import os
from pathlib import Path

import httpx

env_file = Path(__file__).parent / ".env"
if env_file.exists():
    for line in env_file.read_text(encoding="utf-8-sig").splitlines():
        if "=" in line and not line.startswith("#"):
            name, value = line.split("=", 1)
            os.environ.setdefault(name.strip(), value.strip())

URL = os.getenv("SUPABASE_URL", "").rstrip("/")
KEY = os.getenv("SUPABASE_SECRET_KEY", "")
enabled = bool(URL and KEY)


def _request(method, table, params=None, body=None):
    res = httpx.request(method, f"{URL}/rest/v1/{table}", params=params, json=body, timeout=15,
                        headers={"apikey": KEY, "Prefer": "return=representation"})
    res.raise_for_status()
    return res.json()


def rows(table):
    return _request("GET", table, params={"select": "*", "order": "id.asc"})


def insert(table, row):
    return _request("POST", table, body=row)[0]


def update(table, row_id, changes):
    _request("PATCH", table, params={"id": f"eq.{row_id}"}, body=changes)
