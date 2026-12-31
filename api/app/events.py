"""Calendar events, including repeating ones, and the combined calendar feed.

Times are wall-clock times with no zone: "9:00" stays 9:00. For all-day events
the time is dropped and `end` is the last day, inclusive.
"""
import json
from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal

from dateutil import rrule
from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, NaiveDatetime, StringConstraints, model_validator

from . import bible, daily, db, travel, undo
from .common import Body, Text, Title, get_or_404, hidden_tabs

router = APIRouter(prefix="/api", tags=["calendar"])
FREQ = {"daily": rrule.DAILY, "weekly": rrule.WEEKLY, "monthly": rrule.MONTHLY, "yearly": rrule.YEARLY}
Weekday = Annotated[int, Field(ge=0, le=6, description="0 = Monday … 6 = Sunday")]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]


class Recurrence(Body):
    freq: Literal["daily", "weekly", "monthly", "yearly"]
    interval: int = Field(1, ge=1, le=99)
    weekdays: list[Weekday] = Field([], description="Weekly only. Defaults to the start's weekday.")
    until: date | None = Field(None, description="Last day it may repeat, inclusive")
    count: int | None = Field(None, ge=1, le=1000)


class Occurrence(Body):
    title: Title
    notes: Text = ""
    location: Text = ""
    color: Color | None = None
    all_day: bool = False
    start: NaiveDatetime
    end: NaiveDatetime
    remind: int | None = Field(None, ge=-24 * 60, le=14 * 24 * 60, description="Minutes before the start. Below zero is after it, for all-day events.")

    @model_validator(mode="after")
    def check_times(self):
        if self.all_day:
            self.start = datetime.combine(self.start, time())
            self.end = datetime.combine(self.end, time())
        if self.end < self.start:
            raise ValueError("The event ends before it starts")
        return self


class EventIn(Occurrence):
    recurrence: Recurrence | None = None

    @model_validator(mode="after")
    def check_recurrence(self):
        r = self.recurrence
        if r:
            if r.weekdays and r.freq != "weekly":
                raise ValueError("Weekdays only apply to weekly events")
            if r.weekdays and self.start.weekday() not in r.weekdays:
                raise ValueError("The start date must fall on one of the chosen weekdays")
            if r.until and r.count:
                raise ValueError("Use either an end date or a number of times, not both")
            if r.until and r.until < self.start.date():
                raise ValueError("The repeat ends before the event starts")
        return self


def _columns(event: EventIn) -> dict:
    values = event.model_dump(mode="json")
    values["recurrence"] = json.dumps(values["recurrence"]) if event.recurrence else None
    return values


def _load(row) -> tuple[int, EventIn]:
    values = dict(row)
    event_id = values.pop("id")
    values["recurrence"] = json.loads(values["recurrence"]) if values["recurrence"] else None
    return event_id, EventIn(**values)


def _out(row) -> dict:
    event_id, event = _load(row)
    return {"id": event_id, **event.model_dump(mode="json")}


def _rule(event: EventIn) -> rrule.rrule:
    r = event.recurrence
    return rrule.rrule(
        FREQ[r.freq],
        dtstart=event.start,
        interval=r.interval,
        byweekday=r.weekdays or None,
        until=datetime.combine(r.until, time.max) if r.until else None,
        count=r.count,
    )


def _starts(event: EventIn, first: datetime, last: datetime) -> list[datetime]:
    """Original start times from `first` through `last`."""
    if event.recurrence is None:
        return [event.start] if first <= event.start <= last else []
    return _rule(event).between(first, last, inc=True)


def _overlaps(o: Occurrence, first: date, last: date) -> bool:
    return o.start.date() <= last and o.end.date() >= first


def expand(conn, first: date, last: date) -> list[dict]:
    exceptions: dict[int, dict[str, str | None]] = {}
    for row in conn.execute("SELECT * FROM event_exceptions"):
        exceptions.setdefault(row["event_id"], {})[row["occurrence"]] = row["override"]

    items = []
    for row in conn.execute("SELECT * FROM events"):
        event_id, event = _load(row)
        changed = exceptions.get(event_id, {})
        length = event.end - event.start
        found = []
        window = datetime.combine(first, time()) - length, datetime.combine(last, time.max)
        for start in _starts(event, *window):
            if start.isoformat() not in changed:
                once = event.model_copy(update={"start": start, "end": start + length})
                found.append((start.isoformat(), once))
        # A changed occurrence may have moved into this range from outside it.
        found += [(key, Occurrence(**json.loads(o))) for key, o in changed.items() if o]
        items += [
            {
                "type": "event",
                "id": event_id,
                "occurrence": key,
                "repeats": event.recurrence is not None,
                **o.model_dump(mode="json", exclude={"recurrence"}),
            }
            for key, o in found
            if _overlaps(o, first, last)
        ]
    return items


@router.get("/calendar")
def calendar(first: Annotated[date, Query(alias="from")], last: Annotated[date, Query(alias="to")]):
    """Everything on the calendar between two dates, inclusive: events, Google's events, trips, flights,
    Bible readings and to-dos."""
    from . import google  # it builds on this module

    if not timedelta(0) <= last - first <= timedelta(days=400):
        raise HTTPException(422, "Choose a range of up to 400 days, with 'from' before 'to'")
    if first.year < 1900 or last.year > 2200:
        raise HTTPException(422, "Dates must be between 1900 and 2200")
    with db.tx(write=False) as conn:
        items, hidden = expand(conn, first, last) + google.calendar_items(conn, first, last), hidden_tabs(conn)
        if "travel" not in hidden:
            items += travel.calendar_items(conn, first, last)
        if "bible" not in hidden:
            items += bible.calendar_items(conn, first, last)
        if not {"daily", "planner"} <= set(hidden):  # either one shows to-dos
            items += daily.calendar_items(conn, first, last)
    return sorted(items, key=lambda i: (i["start"], not i["all_day"], i["title"]))


@router.post("/events", status_code=201)
def create_event(body: EventIn):
    with db.tx() as conn:
        return _out(get_or_404(conn, "events", db.insert(conn, "events", _columns(body))))


@router.get("/events/{event_id}")
def get_event(event_id: int):
    with db.tx(write=False) as conn:
        return _out(get_or_404(conn, "events", event_id))


@router.put("/events/{event_id}")
def replace_event(event_id: int, body: EventIn):
    """Change the event, or the whole series. If its start or repeat pattern changes,
    earlier changes to single occurrences are dropped because their dates no longer line up."""
    with db.tx() as conn:
        _, old = _load(get_or_404(conn, "events", event_id))
        if (old.start, old.recurrence) != (body.start, body.recurrence):
            conn.execute("DELETE FROM event_exceptions WHERE event_id = ?", [event_id])
        db.update(conn, "events", event_id, _columns(body))
        return _out(get_or_404(conn, "events", event_id))


@router.delete("/events/{event_id}")
def delete_event(event_id: int):
    with db.tx() as conn:
        get_or_404(conn, "events", event_id)
        return undo.remove(conn, "events", "id = ?", [event_id])


def _save_exception(event_id: int, occurrence: datetime, override: str | None) -> dict:
    with db.tx() as conn:
        _, event = _load(get_or_404(conn, "events", event_id))
        if event.recurrence is None:
            raise HTTPException(422, "This event does not repeat; change or delete the event itself")
        if occurrence.tzinfo or not _starts(event, occurrence, occurrence):
            raise HTTPException(404, "The event does not occur at that time")
        key = {"event_id": event_id, "occurrence": occurrence.isoformat()}
        before = conn.execute(
            "SELECT * FROM event_exceptions WHERE event_id = ? AND occurrence = ?", list(key.values())).fetchone()
        conn.execute(
            "INSERT OR REPLACE INTO event_exceptions VALUES (?, ?, ?)",
            [event_id, occurrence.isoformat(), override],
        )
        return undo.replaced(conn, "event_exceptions", key, before, f"Removed “{event.title}” from that day")


@router.put("/events/{event_id}/occurrences/{occurrence}", status_code=204)
def change_occurrence(event_id: int, occurrence: datetime, body: Occurrence):
    """Change one date of a repeating event. `occurrence` is the value from the calendar feed."""
    _save_exception(event_id, occurrence, body.model_dump_json())


class Move(Body):
    start: NaiveDatetime
    occurrence: NaiveDatetime | None = Field(None, description="For a repeating event: which date to move, from the calendar feed")


@router.post("/events/{event_id}/move")
def move_event(event_id: int, body: Move):
    """Dragged to another time. It stays as long as it was, and a repeating event moves on that one date only."""
    with db.tx() as conn:
        row = get_or_404(conn, "events", event_id)
        _, event = _load(row)
        start = datetime.combine(body.start, time()) if event.all_day else body.start
        if event.recurrence is None:
            before = {"start": row["start"], "end": row["end"]}
            old = event
        else:
            if body.occurrence is None:
                raise HTTPException(422, "Say which date of this repeating event to move")
            if not _starts(event, body.occurrence, body.occurrence):
                raise HTTPException(404, "The event does not occur at that time")
            key = {"event_id": event_id, "occurrence": body.occurrence.isoformat()}
            kept = conn.execute(
                "SELECT * FROM event_exceptions WHERE event_id = ? AND occurrence = ?", list(key.values())).fetchone()
            if kept and not kept["override"]:
                raise HTTPException(404, "That date was removed")
            old = Occurrence(**json.loads(kept["override"])) if kept else Occurrence(
                **event.model_dump(exclude={"recurrence", "start", "end"}),
                start=body.occurrence, end=body.occurrence + (event.end - event.start))
            # That date may have been made all-day, or given a time, on its own.
            start = datetime.combine(body.start, time()) if old.all_day else body.start
        try:
            new = {"start": start.isoformat(), "end": (start + (old.end - old.start)).isoformat()}
        except OverflowError:
            raise HTTPException(422, "Choose a nearer date") from None
        when = f"{start:%a, %b} {start.day}" + ("" if old.all_day else f", {start.hour % 12 or 12}:{start:%M %p}")
        label = f"Moved “{old.title}” to {when}" + (", just this once" if event.recurrence else "")
        if event.recurrence is None:
            db.update(conn, "events", event_id, new)
            return undo.changed(conn, "events", event_id, before, label)
        override = Occurrence(**{**old.model_dump(mode="json"), **new}).model_dump_json()
        conn.execute("INSERT OR REPLACE INTO event_exceptions VALUES (?, ?, ?)", [*key.values(), override])
        return undo.replaced(conn, "event_exceptions", key, kept, label)


@router.delete("/events/{event_id}/occurrences/{occurrence}")
def cancel_occurrence(event_id: int, occurrence: datetime):
    """Remove one date of a repeating event."""
    return _save_exception(event_id, occurrence, None)
