"""Reminders for events and to-dos. The open board asks for these and pops them up; nothing is sent anywhere.

Times are wall-clock times where the laptop is, like the calendar's own.
"""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from pydantic import Field

from . import db, events
from .common import Body, setting, utcnow

router = APIRouter(prefix="/api/reminders", tags=["reminders"])
LONGEST = 14 * 24 * 60  # minutes before an event
TODO_WAITS = timedelta(days=7)  # a missed to-do reminder is still shown for this long
KEEP = timedelta(days=60)


class Which(Body):
    key: str = Field(max_length=100)


class Snooze(Which):
    minutes: int = Field(ge=1, le=24 * 60)


def _now(conn) -> datetime:
    return utcnow().astimezone(ZoneInfo(setting(conn, "timezone"))).replace(tzinfo=None)


def _all(conn, now: datetime) -> list[dict]:
    """Every reminder that could be showing now. `over` is when it stops being any use."""
    found = []
    for e in events.expand(conn, now.date() - timedelta(days=1), now.date() + timedelta(minutes=LONGEST, days=1)):
        if e["remind"] is None:
            continue
        start, end = datetime.fromisoformat(e["start"]), datetime.fromisoformat(e["end"])
        when = start - timedelta(minutes=e["remind"])
        over = end + timedelta(days=1) if e["all_day"] else max(end, start + timedelta(minutes=30))
        found.append({"key": f"event {e['id']} {when.isoformat()}", "kind": "event", "id": e["id"], "title": e["title"],
                      "place": e["location"], "start": e["start"], "all_day": e["all_day"], "when": when, "over": over})
    for t in conn.execute("SELECT * FROM todos WHERE remind_at IS NOT NULL AND done_on IS NULL"):
        when = datetime.fromisoformat(t["remind_at"])
        found.append({"key": f"todo {t['id']} {when.isoformat()}", "kind": "todo", "id": t["id"], "title": t["title"],
                      "place": "", "start": when.isoformat(), "all_day": False, "when": when, "over": when + TODO_WAITS})
    return found


@router.get("")
def due():
    with db.tx(write=False) as conn:
        now = _now(conn)
        answered = {r["key"]: r["until"] for r in conn.execute("SELECT * FROM reminder_answers")}
        showing = []
        for r in _all(conn, now):
            if r["key"] in answered:
                if answered[r["key"]] is None:
                    continue
                again = datetime.fromisoformat(answered[r["key"]])
                # Snoozed past its end, it still comes back once more, as asked.
                r["when"], r["over"] = again, max(r["over"], again + timedelta(hours=1))
            if r["when"] <= now < r["over"]:
                showing.append(r)
        return [{k: v for k, v in r.items() if k not in ("when", "over")}
                for r in sorted(showing, key=lambda r: (r["when"], r["title"]))]


def _answer(key: str, minutes: int | None) -> None:
    with db.tx() as conn:
        now = _now(conn)
        until = (now + timedelta(minutes=minutes)).isoformat() if minutes else None
        conn.execute("DELETE FROM reminder_answers WHERE at < ?", [(now - KEEP).isoformat()])
        conn.execute("INSERT OR REPLACE INTO reminder_answers VALUES (?, ?, ?)", [key, until, now.isoformat()])


@router.post("/dismiss", status_code=204)
def dismiss(body: Which):
    """Gone on every device."""
    _answer(body.key, None)


@router.post("/snooze", status_code=204)
def snooze(body: Snooze):
    _answer(body.key, body.minutes)
