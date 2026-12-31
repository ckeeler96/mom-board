"""Deleting that can be taken back for a short while.

Before rows go, they are copied here with everything that hangs off them, found through the
database's own foreign keys, so a trip comes back with its flights and a plan with its progress.
"""
import json
import secrets
import sqlite3
import time

from fastapi import APIRouter, HTTPException

from . import db

KEEP_SECONDS = 10 * 60
ALONG = {  # said when more goes than the one thing named
    "trips": " and everything in it", "bible_plans": " and its progress", "habits": " and its history",
}
KINDS = {"flights": "Flight", "drives": "Drive", "bible_notes": "Note"}  # things without a name of their own

router = APIRouter(prefix="/api", tags=["undo"])


def _collect(conn, table: str, rows: list, steps: dict) -> None:
    steps["rows"] += [[table, dict(r)] for r in rows]
    for (other,) in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
        for key in conn.execute(f"PRAGMA foreign_key_list({other})").fetchall():
            if key["table"] != table:
                continue
            for row in rows:
                held = conn.execute(
                    f"SELECT rowid AS _rowid, * FROM {other} WHERE {key['from']} = ?", [row[key["to"]]]).fetchall()
                if key["on_delete"] == "CASCADE":
                    children = [{k: r[k] for k in r.keys() if k != "_rowid"} for r in held]
                    if children:
                        _collect(conn, other, children, steps)
                else:  # SET NULL: the row stays, but forgets what it pointed at
                    steps["links"] += [[other, r["_rowid"], key["from"], r[key["from"]]] for r in held]


def _keep(conn, label: str, steps: dict) -> dict:
    now, token = time.time(), secrets.token_urlsafe(16)
    conn.execute("DELETE FROM undo WHERE at < ?", [now - KEEP_SECONDS])
    conn.execute("INSERT INTO undo VALUES (?, ?, ?)", [token, now, json.dumps(steps)])
    return {"undo": token, "label": label}


def remove(conn, table: str, where: str, values: list, label: str | None = None) -> dict:
    """Delete rows, and return what the page needs to offer Undo."""
    rows = conn.execute(f"SELECT * FROM {table} WHERE {where}", values).fetchall()
    if not rows:
        return {"undo": None, "label": ""}
    steps = {"rows": [], "links": [], "drop": []}
    _collect(conn, table, rows, steps)
    conn.execute(f"DELETE FROM {table} WHERE {where}", values)
    if label is None:
        row = dict(rows[0])
        name = row.get("name") or row.get("title")
        label = f"Deleted “{name}”{ALONG.get(table, '')}" if name else f"{KINDS.get(table, 'Item')} deleted"
    return _keep(conn, label, steps)


def replaced(conn, table: str, key: dict, before: sqlite3.Row | None, label: str) -> dict:
    """Offer Undo for a row that was written over: put back what was there, or nothing."""
    rows = [[table, dict(before)]] if before else []
    return _keep(conn, label, {"rows": rows, "links": [], "drop": [[table, key]]})


def changed(conn, table: str, row_id: int, before: dict, label: str) -> dict:
    """Offer Undo for a small change: put just these columns back, leaving any later edit to the rest alone."""
    return _keep(conn, label, {"rows": [], "links": [], "drop": [], "set": [[table, row_id, before]]})


@router.post("/undo/{token}", status_code=204)
def undo(token: str):
    try:
        with db.tx() as conn:
            kept = conn.execute("SELECT * FROM undo WHERE token = ? AND at >= ?", [token, time.time() - KEEP_SECONDS]).fetchone()
            if kept is None:
                raise HTTPException(404, "It's too late to undo that")
            conn.execute("DELETE FROM undo WHERE token = ?", [token])
            steps = json.loads(kept["steps"])
            for table, key in steps["drop"]:
                conn.execute(f"DELETE FROM {table} WHERE {' AND '.join(f'{k} = ?' for k in key)}", list(key.values()))
            for table, row_id, values in steps.get("set", []):
                db.update(conn, table, row_id, values)
            for table, row in steps["rows"]:
                db.insert(conn, table, row)
            for table, rowid, column, value in steps["links"]:
                conn.execute(f"UPDATE {table} SET {column} = ? WHERE rowid = ? AND {column} IS NULL", [value, rowid])
    except sqlite3.IntegrityError:
        raise HTTPException(409, "That can't be undone, because something new has taken its place") from None
