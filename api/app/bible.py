"""Bible-in-a-year plans, single-book studies, progress and notes."""
import json
from datetime import date, timedelta
from itertools import groupby
from statistics import median
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import AfterValidator, Field, model_validator

from . import db, undo
from .bible_data import BOOKS, NEW_TESTAMENT, OLD_TESTAMENT, chapters, label
from .bible_words import WORDS
from .common import Body, Text, Title, get_or_404, today, utcnow
from .pacing import balance

router = APIRouter(prefix="/api/bible", tags=["bible"])
WORDS_PER_MINUTE = 200  # an unhurried pace; most adults read silently a little faster


def _known_book(name: str) -> str:
    if name not in BOOKS:
        raise ValueError(f"Unknown book: {name}")
    return name


Book = Annotated[str, AfterValidator(_known_book)]


def _length(ref) -> int:
    """Words in a chapter, given anything with a book and a chapter."""
    return WORDS[ref["book"]][ref["chapter"] - 1]


def _minutes(words: float) -> int:
    return max(1, round(words / WORDS_PER_MINUTE))


def _year_end(start: date) -> date:
    """The day before the same date next year, so a year with a leap day has 366 days."""
    try:
        again = start.replace(year=start.year + 1)
    except ValueError:  # February 29
        again = date(start.year + 1, 3, 1)
    return again - timedelta(days=1)


def _schedule(refs: list, days: int, side_by_side: bool, already: list[int] | None = None) -> list[tuple[int, object]]:
    """(day number, chapter) for every chapter, with days as equal in reading time as whole chapters allow.

    Side by side, the Testament with fewer chapters left is placed first, evenly, and the other is fitted
    around it. A day with a long Gospel chapter then gets less Old Testament."""
    already = list(already or [0] * days)
    tracks = [[r for r in refs if (r["book"] in NEW_TESTAMENT) is new] for new in (False, True)] if side_by_side else [refs]
    placed = []
    for track in sorted(filter(None, tracks), key=len):
        for day, ref in zip(balance([_length(r) for r in track], days, already.copy()), track):
            already[day] += _length(ref)
            placed.append((day, ref))
    if side_by_side:
        placed.sort(key=lambda p: (p[0], p[1]["book"] in NEW_TESTAMENT))  # stable: chapters stay in order
    return placed


class YearPlan(Body):
    name: Title = "Bible in a year"
    start_date: date
    reading_order: Literal["canonical", "mixed", "custom"] = Field(
        "canonical",
        description="canonical: Genesis to Revelation. mixed: Old Testament daily, with New Testament most days."
        " custom: pick which book comes next.",
    )
    first_books: list[Book] = Field([], description="custom only: books to start with; the rest follow in Bible order")

    @model_validator(mode="after")
    def check_first_books(self):
        if self.first_books and self.reading_order != "custom":
            raise ValueError("Choosing the first books needs the custom order")
        if len(set(self.first_books)) != len(self.first_books):
            raise ValueError("Each book can be listed once")
        return self


class BookPlan(Body):
    name: Title | None = None
    books: list[Book] = Field(min_length=1, max_length=66)
    start_date: date
    chapters_per_day: int | None = Field(None, ge=1, le=50, description="Leave out to study at your own pace")

    @model_validator(mode="after")
    def no_repeats(self):
        if len(set(self.books)) != len(self.books):
            raise ValueError("Each book can be listed once")
        return self


class BookOrder(Body):
    books: list[Book] = Field(max_length=66, description="The books she picked, in order. The rest follow in Bible order")

    @model_validator(mode="after")
    def no_repeats(self):
        if len(set(self.books)) != len(self.books):
            raise ValueError("Each book can be listed once")
        return self


class PlanChange(Body):
    name: Title | None = None
    archived: bool | None = None


class Mark(Body):
    reading_ids: list[int] = Field(min_length=1, max_length=1189)
    read: bool = True
    read_on: date | None = Field(None, description="Defaults to today; use it to record earlier reading")


class Reschedule(Body):
    end_date: date | None = Field(None, description="Defaults to the plan's current end date")


class NoteIn(Body):
    book: Book
    chapter: int | None = Field(None, ge=1, description="Leave out for a note about the whole book")
    body: Annotated[Text, Field(min_length=1)]

    @model_validator(mode="after")
    def chapter_exists(self):
        if self.chapter and self.chapter > BOOKS[self.book]:
            raise ValueError(f"{self.book} has {BOOKS[self.book]} chapters")
        return self


def _streaks(days: set[date], now: date) -> tuple[int, int]:
    """(current, longest) runs of days with reading. Today not being done yet does not break a run."""
    longest = run = 0
    previous = None
    for day in sorted(days):
        run = run + 1 if previous and day - previous == timedelta(days=1) else 1
        longest = max(longest, run)
        previous = day
    current = run if previous and now - previous <= timedelta(days=1) else 0
    return current, longest


def _readings(conn, plan_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT id, day, book, chapter, read_on FROM bible_readings WHERE plan_id = ? ORDER BY seq", [plan_id]
    )
    return [dict(r) for r in rows]


def _daily(scheduled: list[dict]) -> dict | None:
    """How long the days take: the usual one, the shortest and the longest."""
    days: dict[str, int] = {}
    for r in scheduled:
        days[r["day"]] = days.get(r["day"], 0) + _length(r)
    if not days:
        return None
    return {"typical": _minutes(median(days.values())), "low": _minutes(min(days.values())), "high": _minutes(max(days.values()))}


def _started(readings: list[dict]) -> str | None:
    """The book she is part-way through, if that is what comes next."""
    book = next((r["book"] for r in readings if not r["read_on"]), None)
    return book if any(r["read_on"] and r["book"] == book for r in readings) else None


def _picked(plan, readings: list[dict]) -> list[str]:
    """The unfinished books she put in an order herself. A book she is part-way through is always among them."""
    left = list(dict.fromkeys(r["book"] for r in readings if not r["read_on"]))
    if plan["picked"] is not None:
        picked = [b for b in json.loads(plan["picked"]) if b in left]
    else:  # arranged before picks were kept: everything ahead of the part that is simply in Bible order
        places, n = [list(BOOKS).index(b) for b in left], len(left)
        while n > 1 and places[n - 2] < places[n - 1]:
            n -= 1
        picked = left[:n - 1] if n > 1 else []
    started = _started(readings)
    return picked if started is None or started in picked else [started, *picked]


def _summary(conn, plan) -> dict:
    now = today(conn)
    readings = _readings(conn, plan["id"])
    unread = [r for r in readings if not r["read_on"]]
    overdue = [r for r in unread if r["day"] and r["day"] < now.isoformat()]
    current, longest = _streaks({date.fromisoformat(r["read_on"]) for r in readings if r["read_on"]}, now)
    todays = [r for r in readings if r["day"] == now.isoformat()]
    days_left = plan["end_date"] and (date.fromisoformat(plan["end_date"]) - now).days + 1
    return {
        **{k: v for k, v in dict(plan).items() if k != "balanced"},
        "archived": bool(plan["archived"]),
        "picked": _picked(plan, readings),
        "started": _started(readings),
        "chapters_total": len(readings),
        "chapters_read": len(readings) - len(unread),
        "percent": round(100 * (len(readings) - len(unread)) / len(readings), 1),
        "finished": not unread,
        "current_streak": current,
        "longest_streak": longest,
        "chapters_overdue": len(overdue),
        "days_overdue": len({r["day"] for r in overdue}),
        "today": {"label": label([(r["book"], r["chapter"]) for r in todays]), "readings": todays,
                  "minutes": _minutes(sum(map(_length, todays))) if todays else None},
        "daily_minutes": _daily([r for r in readings if r["day"] and r["day"] >= now.isoformat()]),
        # What a day would take if everything missed were spread over the time that is left.
        "catch_up_minutes": _minutes(sum(map(_length, unread)) / days_left) if overdue and days_left and days_left > 0 else None,
        "next": unread[0] if unread else None,
    }


def _create(plan: dict, readings: list[dict]) -> dict:
    with db.tx() as conn:
        plan_id = db.insert(conn, "bible_plans", plan | {"balanced": 1})
        conn.executemany(
            "INSERT INTO bible_readings (plan_id, seq, day, book, chapter) VALUES (?, ?, ?, ?, ?)",
            [(plan_id, i, r["day"], r["book"], r["chapter"]) for i, r in enumerate(readings)],
        )
        return _summary(conn, get_or_404(conn, "bible_plans", plan_id))


def _preview(plan: dict, readings: list[dict]) -> dict:
    """What a plan would be like, without starting it."""
    return {
        "chapters": len(readings),
        "end_date": plan["end_date"],
        "daily_minutes": _daily([r for r in readings if r["day"]]),
        "total_minutes": _minutes(sum(map(_length, readings))),
    }


@router.get("/books")
def list_books():
    return [
        {"name": name, "chapters": count, "testament": "old" if name in OLD_TESTAMENT else "new"}
        for name, count in BOOKS.items()
    ]


def _refs(books: list[str]) -> list[dict]:
    return [{"book": b, "chapter": c} for b, c in chapters(books)]


def _year(body: YearPlan) -> tuple[dict, list[dict]]:
    end = _year_end(body.start_date)
    books = [*body.first_books, *(b for b in BOOKS if b not in body.first_books)]
    scheduled = _schedule(_refs(books), (end - body.start_date).days + 1, body.reading_order == "mixed")
    plan = body.model_dump(mode="json", exclude={"first_books"}) | {
        "kind": "year", "end_date": end.isoformat(), "picked": json.dumps(body.first_books)}
    return plan, [ref | {"day": (body.start_date + timedelta(days=d)).isoformat()} for d, ref in scheduled]


def _study(body: BookPlan) -> tuple[dict, list[dict]]:
    """She picks the number of chapters a day, so that is exactly what each day gets."""
    refs, pace = _refs(body.books), body.chapters_per_day
    days = [(body.start_date + timedelta(days=i // pace)).isoformat() if pace else None for i in range(len(refs))]
    plan = {"name": body.name or ", ".join(body.books)[:200], "kind": "book",
            "start_date": body.start_date.isoformat(), "end_date": days[-1], "picked": json.dumps(body.books)}
    return plan, [ref | {"day": day} for day, ref in zip(days, refs)]


@router.post("/plans/year", status_code=201)
def create_year_plan(body: YearPlan):
    return _create(*_year(body))


@router.post("/plans/book", status_code=201)
def create_book_plan(body: BookPlan):
    return _create(*_study(body))


@router.post("/plans/year/preview")
def preview_year_plan(body: YearPlan):
    return _preview(*_year(body))


@router.post("/plans/book/preview")
def preview_book_plan(body: BookPlan):
    return _preview(*_study(body))


@router.get("/plans")
def list_plans(archived: bool = False):
    with db.tx(write=False) as conn:
        rows = conn.execute("SELECT * FROM bible_plans WHERE archived = ? ORDER BY start_date, id", [archived])
        return [_summary(conn, plan) for plan in rows.fetchall()]


@router.get("/plans/{plan_id}")
def get_plan(plan_id: int):
    """Progress plus every chapter in the plan."""
    with db.tx(write=False) as conn:
        plan = get_or_404(conn, "bible_plans", plan_id)
        return {**_summary(conn, plan), "readings": _readings(conn, plan_id)}


@router.patch("/plans/{plan_id}")
def change_plan(plan_id: int, body: PlanChange):
    with db.tx() as conn:
        get_or_404(conn, "bible_plans", plan_id)
        if values := body.model_dump(exclude_none=True):
            db.update(conn, "bible_plans", plan_id, values)
        return _summary(conn, get_or_404(conn, "bible_plans", plan_id))


@router.delete("/plans/{plan_id}")
def delete_plan(plan_id: int):
    """Deletes the plan and its progress. Notes are kept."""
    with db.tx() as conn:
        get_or_404(conn, "bible_plans", plan_id)
        return undo.remove(conn, "bible_plans", "id = ?", [plan_id])


@router.post("/plans/{plan_id}/mark")
def mark_readings(plan_id: int, body: Mark):
    """Mark chapters read or unread. A chapter already read keeps its date unless read_on is given."""
    with db.tx() as conn:
        plan = get_or_404(conn, "bible_plans", plan_id)
        now = today(conn)
        if body.read_on and body.read_on > now:
            raise HTTPException(422, "The reading date can't be in the future")
        ids = set(body.reading_ids)
        if not ids <= {r["id"] for r in _readings(conn, plan_id)}:
            raise HTTPException(422, "Some of those chapters are not in this plan")
        if not body.read:
            sql, value = "UPDATE bible_readings SET read_on = ? WHERE id = ?", None
        elif body.read_on:
            sql, value = "UPDATE bible_readings SET read_on = ? WHERE id = ?", body.read_on.isoformat()
        else:
            sql, value = "UPDATE bible_readings SET read_on = coalesce(read_on, ?) WHERE id = ?", now.isoformat()
        conn.executemany(sql, [(value, i) for i in ids])
        return _summary(conn, plan)


def _arrange(conn, unread: list, placed: list[tuple[str | None, dict]]) -> None:
    """Give the unread chapters new days, in the given order, in the positions they already hold."""
    # Step aside first so no two rows share a position part-way through.
    conn.executemany("UPDATE bible_readings SET seq = -1 - seq WHERE id = ?", [(r["id"],) for r in unread])
    conn.executemany(
        "UPDATE bible_readings SET seq = ?, day = ? WHERE id = ?",
        [(seq, day, r["id"]) for seq, (day, r) in zip(sorted(r["seq"] for r in unread), placed)],
    )


def _even_out(conn, plan, unread: list) -> None:
    """Balance the unread chapters, in the order given, over the days that still have some.
    What was already read on those days counts towards them."""
    days = sorted({r["day"] for r in unread})
    done = conn.execute("SELECT day, book, chapter FROM bible_readings WHERE plan_id = ? AND read_on IS NOT NULL", [plan["id"]])
    already = dict.fromkeys(days, 0)
    for r in done:
        if r["day"] in already:
            already[r["day"]] += _length(r)
    scheduled = _schedule(unread, len(days), plan["reading_order"] == "mixed", [already[d] for d in days])
    _arrange(conn, unread, [(days[d], r) for d, r in scheduled])


def _unread(conn, plan_id: int) -> list:
    return conn.execute(
        "SELECT id, seq, day, book, chapter FROM bible_readings WHERE plan_id = ? AND read_on IS NULL ORDER BY seq", [plan_id],
    ).fetchall()


def _set_pace(conn, plan) -> bool:
    """Whether a study still has the fixed number of chapters a day it was started with (or none at all)."""
    if plan["kind"] != "book":
        return False
    counts = [n for (n,) in conn.execute("SELECT count(*) FROM bible_readings WHERE plan_id = ? GROUP BY day ORDER BY day", [plan["id"]])]
    return len(set(counts[:-1])) <= 1 and counts[-1] <= counts[0]


def balance_older_plans() -> None:
    """Year plans made before reading time was counted gave every chapter the same weight. Once, spread what is
    still unread over the same days by length instead. Nothing already read changes, nor does the finish date."""
    with db.tx() as conn:
        for plan in conn.execute("SELECT * FROM bible_plans WHERE NOT balanced").fetchall():
            if plan["kind"] == "year" and (unread := _unread(conn, plan["id"])):
                _even_out(conn, plan, unread)
            conn.execute("UPDATE bible_plans SET balanced = 1 WHERE id = ?", [plan["id"]])


@router.put("/plans/{plan_id}/order")
def reorder_books(plan_id: int, body: BookOrder):
    """Choose what comes next. Unread chapters move into the new book order, over the same days, and each
    day's amount is worked out again to fit the new order. Everything already read stays as it is."""
    with db.tx() as conn:
        plan = get_or_404(conn, "bible_plans", plan_id)
        if plan["reading_order"] == "mixed":
            raise HTTPException(422, "This plan reads both Testaments side by side, so its books can't be reordered")
        unread = _unread(conn, plan_id)
        readings = _readings(conn, plan_id)
        if not set(body.books) <= {r["book"] for r in readings}:
            raise HTTPException(422, "Some of those books are not in this plan")
        if not unread:
            raise HTTPException(422, "This plan is already finished")
        plan = dict(plan) | {"picked": json.dumps(body.books)}
        books = _picked(plan, readings)
        books += [b for b in BOOKS if b not in books]
        ordered = sorted(unread, key=lambda r: (books.index(r["book"]), r["chapter"]))
        if _set_pace(conn, plan):
            _arrange(conn, unread, list(zip([r["day"] for r in unread], ordered)))
        else:
            _even_out(conn, plan, ordered)
        db.update(conn, "bible_plans", plan_id, {
            "picked": plan["picked"], "reading_order": "custom" if plan["kind"] == "year" else None})
        return _summary(conn, get_or_404(conn, "bible_plans", plan_id))


@router.post("/plans/{plan_id}/reschedule")
def reschedule(plan_id: int, body: Reschedule):
    """Catch up: spread the unread chapters from today through the end date, each day about as long."""
    with db.tx() as conn:
        plan = get_or_404(conn, "bible_plans", plan_id)
        now = today(conn)
        start = max(now, date.fromisoformat(plan["start_date"]))
        end = body.end_date or (plan["end_date"] and date.fromisoformat(plan["end_date"]))
        if not end or end < start:
            raise HTTPException(422, "Choose an end date that is today or later")
        unread = _unread(conn, plan_id)
        if not unread:
            raise HTTPException(422, "This plan is already finished")
        days = (end - start).days + 1
        done = conn.execute("SELECT book, chapter FROM bible_readings WHERE plan_id = ? AND read_on = ?", [plan_id, start.isoformat()])
        read_today = sum(map(_length, done))
        if days > 1 and read_today >= (sum(map(_length, unread)) + read_today) / days:
            start, days, read_today = start + timedelta(days=1), days - 1, 0  # a full day's reading is done already
        scheduled = _schedule(unread, days, plan["reading_order"] == "mixed", [read_today] + [0] * (days - 1))
        _arrange(conn, unread, [((start + timedelta(days=d)).isoformat(), r) for d, r in scheduled])
        db.update(conn, "bible_plans", plan_id, {"end_date": end.isoformat()})
        return _summary(conn, get_or_404(conn, "bible_plans", plan_id))


@router.get("/notes")
def list_notes(book: str | None = None, chapter: int | None = None):
    with db.tx(write=False) as conn:
        rows = conn.execute(
            "SELECT * FROM bible_notes WHERE (?1 IS NULL OR book = ?1) AND (?2 IS NULL OR chapter = ?2)"
            " ORDER BY updated_at DESC, id DESC",
            (book, chapter),
        )
        return [dict(r) for r in rows]


@router.post("/notes", status_code=201)
def create_note(body: NoteIn):
    now = utcnow().isoformat()
    with db.tx() as conn:
        note_id = db.insert(conn, "bible_notes", body.model_dump() | {"created_at": now, "updated_at": now})
        return dict(get_or_404(conn, "bible_notes", note_id))


@router.put("/notes/{note_id}")
def replace_note(note_id: int, body: NoteIn):
    with db.tx() as conn:
        get_or_404(conn, "bible_notes", note_id)
        db.update(conn, "bible_notes", note_id, body.model_dump() | {"updated_at": utcnow().isoformat()})
        return dict(get_or_404(conn, "bible_notes", note_id))


@router.delete("/notes/{note_id}")
def delete_note(note_id: int):
    with db.tx() as conn:
        get_or_404(conn, "bible_notes", note_id)
        return undo.remove(conn, "bible_notes", "id = ?", [note_id])


def calendar_items(conn, first: date, last: date) -> list[dict]:
    rows = conn.execute(
        "SELECT p.id AS plan_id, p.name, r.day, r.book, r.chapter, r.read_on FROM bible_readings r"
        " JOIN bible_plans p ON p.id = r.plan_id WHERE NOT p.archived AND r.day BETWEEN ? AND ?"
        " ORDER BY p.id, r.day, r.seq",
        [first.isoformat(), last.isoformat()],
    )
    items = []
    for (plan_id, name, day), group in groupby(rows, key=lambda r: (r["plan_id"], r["name"], r["day"])):
        group = list(group)
        items.append({
            "type": "reading",
            "id": plan_id,
            "title": label([(r["book"], r["chapter"]) for r in group]),
            "plan": name,
            "all_day": True,
            "start": f"{day}T00:00:00",
            "end": f"{day}T00:00:00",
            "done": all(r["read_on"] for r in group),
        })
    return items
