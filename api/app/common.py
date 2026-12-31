import json
import sqlite3
from datetime import date, datetime
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, StringConstraints

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Text = Annotated[str, StringConstraints(max_length=20_000)]


class Body(BaseModel):
    """Request body that rejects misspelled or unknown fields."""

    model_config = ConfigDict(extra="forbid")


def setting(conn, key: str) -> str | None:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", [key]).fetchone()
    return row and row["value"]


def save_setting(conn, key: str, value: str | None) -> None:
    conn.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", [key, value])


def hidden_tabs(conn) -> list[str]:
    """Tabs switched off in Settings. What's in them is kept, just not shown or updated."""
    return json.loads(setting(conn, "hidden_tabs") or "[]")


def utcnow() -> datetime:
    return datetime.now(ZoneInfo("UTC"))


def today(conn) -> date:
    """Today where she is; the container's own clock runs on UTC."""
    return utcnow().astimezone(ZoneInfo(setting(conn, "timezone"))).date()


def get_or_404(conn, table: str, row_id: int) -> sqlite3.Row:
    row = conn.execute(f"SELECT * FROM {table} WHERE id = ?", [row_id]).fetchone()
    if row is None:
        raise HTTPException(404, f"{table.rstrip('s').replace('_', ' ').capitalize()} not found")
    return row
