"""Habits, vitamins, water, mood, energy, a note for each day, and to-dos."""
import json
from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import Field, NaiveDatetime, StringConstraints

from . import db, undo
from .common import Body, Text, Title, get_or_404, save_setting, setting, today

router = APIRouter(prefix="/api", tags=["daily"])
WATER_GOAL = 8
DONE_SHOWN_FOR = timedelta(days=30)

Level = Annotated[int, Field(ge=1, le=5)]
Dose = Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)]
Weekday = Annotated[int, Field(ge=0, le=6, description="0 = Monday … 6 = Sunday")]


class HabitIn(Body):
    name: Title
    kind: Literal["habit", "vitamin"] = "habit"
    weekdays: list[Weekday] = Field([], description="Empty means every day")
    dose: Dose = Field("", description="How much each time, such as 2000 IU")
    times: int = Field(1, ge=1, le=6, description="How many times a day")


class Done(Body):
    done: bool


class Taken(Body):
    taken: int = Field(ge=0, le=6, description="Times done that day")


class DayChange(Body):
    """Only the fields that are sent change. Mood and energy can be cleared with null."""

    water: int = Field(0, ge=0, le=50)
    mood: Level | None = None
    energy: Level | None = None
    note: Text = ""


class NoteLine(Body):
    text: Text = Field(min_length=1)


class WaterGoal(Body):
    glasses: int = Field(ge=1, le=30)


class TodoIn(Body):
    title: Title
    notes: Text = ""
    due: date | None = None
    remind_at: NaiveDatetime | None = None
    project_id: int | None = None


class TodoMove(Body):
    due: date | None = Field(description="null: not planned for any day")


def _scheduled(weekdays: list[int], day: date) -> bool:
    return not weekdays or day.weekday() in weekdays


def _streak(weekdays: list[int], done: set[date], day: date) -> int:
    """Scheduled days done in a row, up to `day`. Not having done `day` itself yet doesn't end it."""
    count = 0
    earliest = min(done, default=day)
    check = day if day in done else day - timedelta(days=1)
    while check >= earliest:
        if check in done:
            count += 1
        elif _scheduled(weekdays, check):
            break
        check -= timedelta(days=1)
    return count


def _habit(row) -> dict:
    return {**dict(row), "weekdays": json.loads(row["weekdays"])}


def _habits_on(conn, day: date) -> list[dict]:
    # The log keeps the dose of the time, so changing a dose doesn't rewrite the past.
    logs: dict[int, dict[date, dict]] = {}
    for r in conn.execute("SELECT * FROM habit_log WHERE day <= ?", [day.isoformat()]):
        logs.setdefault(r["habit_id"], {})[date.fromisoformat(r["day"])] = dict(r)
    week = [day - timedelta(days=n) for n in range(6, -1, -1)]
    habits = []
    for row in conn.execute("SELECT * FROM habits ORDER BY id"):
        habit, log = _habit(row), logs.get(row["id"], {})

        def on(d: date) -> dict:
            entry = log.get(d) or {"taken": 0, "times": habit["times"], "dose": ""}
            return {
                "scheduled": _scheduled(habit["weekdays"], d),
                "taken": entry["taken"], "times": entry["times"], "dose": entry["dose"] or habit["dose"],
                "done": entry["taken"] >= entry["times"],
            }

        habits.append({
            **habit,
            "streak": _streak(habit["weekdays"], {d for d in log if on(d)["done"]}, day),
            "week": [{"day": d, **on(d)} for d in week],
            "that_day": on(day),
        })
    return habits


def _day(conn, day: date) -> dict:
    row = conn.execute("SELECT * FROM days WHERE day = ?", [day.isoformat()]).fetchone()
    return dict(row) if row else {"day": day.isoformat(), "water": 0, "mood": None, "energy": None, "note": ""}


def _summary(conn, day: date) -> dict:
    return {
        **_day(conn, day),
        "water_goal": int(setting(conn, "water_goal") or WATER_GOAL),
        "habits": _habits_on(conn, day),
        "recent": [{k: v for k, v in _day(conn, day - timedelta(days=n)).items() if k != "note"}
                   for n in range(6, -1, -1)],
    }


def _not_future(conn, day: date) -> None:
    if day > today(conn):
        raise HTTPException(422, "That day hasn't happened yet")


@router.get("/daily/{day}")
def get_day(day: date):
    with db.tx(write=False) as conn:
        return _summary(conn, day)


@router.patch("/daily/{day}")
def change_day(day: date, body: DayChange):
    with db.tx() as conn:
        _not_future(conn, day)
        values = _day(conn, day) | body.model_dump(exclude_unset=True)
        conn.execute("INSERT OR REPLACE INTO days VALUES (:day, :water, :mood, :energy, :note)", values)
        return _summary(conn, day)


@router.post("/daily/{day}/note")
def add_to_note(day: date, body: NoteLine):
    """Add a paragraph under the day's note, keeping what is there."""
    with db.tx() as conn:
        _not_future(conn, day)
        values = _day(conn, day)
        values["note"] = f"{values['note']}\n\n{body.text}".strip()
        if len(values["note"]) > 20_000:
            raise HTTPException(422, "Today's note is full")
        conn.execute("INSERT OR REPLACE INTO days VALUES (:day, :water, :mood, :energy, :note)", values)
        return _summary(conn, day)


@router.put("/water-goal", status_code=204)
def set_water_goal(body: WaterGoal):
    with db.tx() as conn:
        save_setting(conn, "water_goal", str(body.glasses))


def _habit_values(body: HabitIn) -> dict:
    # Every weekday chosen is the same as every day.
    weekdays = sorted(set(body.weekdays))
    return body.model_dump(include={"name", "kind", "dose", "times"}) | {"weekdays": json.dumps([] if len(weekdays) == 7 else weekdays)}


def _log(conn, habit_id: int, day: date, taken: int) -> None:
    if taken == 0:
        conn.execute("DELETE FROM habit_log WHERE habit_id = ? AND day = ?", [habit_id, day.isoformat()])
        return
    conn.execute(
        """INSERT INTO habit_log (habit_id, day, taken, times, dose)
           SELECT id, ?, ?, times, dose FROM habits WHERE id = ?
           ON CONFLICT (habit_id, day) DO UPDATE SET taken = excluded.taken""",
        [day.isoformat(), taken, habit_id])


@router.post("/habits", status_code=201)
def create_habit(body: HabitIn):
    with db.tx() as conn:
        habit_id = db.insert(conn, "habits", _habit_values(body))
        return _habit(get_or_404(conn, "habits", habit_id))


@router.put("/habits/{habit_id}")
def replace_habit(habit_id: int, body: HabitIn):
    with db.tx() as conn:
        get_or_404(conn, "habits", habit_id)
        db.update(conn, "habits", habit_id, _habit_values(body))
        # Today isn't history yet, so a new dose counts for it too.
        conn.execute("UPDATE habit_log SET dose = ?, times = ? WHERE habit_id = ? AND day = ?",
                     [body.dose, body.times, habit_id, today(conn).isoformat()])
        return _habit(get_or_404(conn, "habits", habit_id))


@router.delete("/habits/{habit_id}")
def delete_habit(habit_id: int):
    """Also deletes its history."""
    with db.tx() as conn:
        get_or_404(conn, "habits", habit_id)
        return undo.remove(conn, "habits", "id = ?", [habit_id])


@router.put("/habits/{habit_id}/days/{day}", status_code=204)
def log_habit(habit_id: int, day: date, body: Taken):
    with db.tx() as conn:
        get_or_404(conn, "habits", habit_id)
        _not_future(conn, day)
        _log(conn, habit_id, day, body.taken)


# ---------- To-dos ----------


@router.get("/todos")
def list_todos():
    """Open to-dos, soonest first, then those finished in the last month, newest first."""
    with db.tx(write=False) as conn:
        still_open = conn.execute("SELECT * FROM todos WHERE done_on IS NULL ORDER BY due IS NULL, due, id").fetchall()
        done = conn.execute("SELECT * FROM todos WHERE done_on >= ? ORDER BY done_on DESC, id DESC",
                            [(today(conn) - DONE_SHOWN_FOR).isoformat()]).fetchall()
        return [dict(r) for r in still_open + done]


def _check_project(conn, body: TodoIn) -> None:
    if body.project_id is not None:
        get_or_404(conn, "projects", body.project_id)


@router.post("/todos", status_code=201)
def create_todo(body: TodoIn):
    with db.tx() as conn:
        _check_project(conn, body)
        return dict(get_or_404(conn, "todos", db.insert(conn, "todos", body.model_dump(mode="json"))))


@router.put("/todos/{todo_id}")
def replace_todo(todo_id: int, body: TodoIn):
    with db.tx() as conn:
        get_or_404(conn, "todos", todo_id)
        _check_project(conn, body)
        db.update(conn, "todos", todo_id, body.model_dump(mode="json"))
        return dict(get_or_404(conn, "todos", todo_id))


@router.post("/todos/{todo_id}/move")
def move_todo(todo_id: int, body: TodoMove):
    """Planned for another day. A reminder moves along with it."""
    with db.tx() as conn:
        old = get_or_404(conn, "todos", todo_id)
        values = {"due": body.due and body.due.isoformat()}
        if old["remind_at"] and old["due"] and body.due:
            shift = body.due - date.fromisoformat(old["due"])
            values["remind_at"] = (datetime.fromisoformat(old["remind_at"]) + shift).isoformat()
        db.update(conn, "todos", todo_id, values)
        where = f"to {body.due:%a, %b} {body.due.day}" if body.due else "off the week"
        return undo.changed(conn, "todos", todo_id, {k: old[k] for k in values}, f"Moved “{old['title']}” {where}")


@router.post("/todos/{todo_id}/done")
def finish_todo(todo_id: int, body: Done):
    with db.tx() as conn:
        get_or_404(conn, "todos", todo_id)
        db.update(conn, "todos", todo_id, {"done_on": today(conn).isoformat() if body.done else None})
        return dict(get_or_404(conn, "todos", todo_id))


@router.delete("/todos/{todo_id}")
def delete_todo(todo_id: int):
    with db.tx() as conn:
        get_or_404(conn, "todos", todo_id)
        return undo.remove(conn, "todos", "id = ?", [todo_id])


def calendar_items(conn, first: date, last: date) -> list[dict]:
    rows = conn.execute("SELECT * FROM todos WHERE due BETWEEN ? AND ?", [first.isoformat(), last.isoformat()])
    return [
        {"type": "todo", "id": r["id"], "title": r["title"], "all_day": True, "done": r["done_on"] is not None,
         "start": f"{r['due']}T00:00:00", "end": f"{r['due']}T00:00:00"}
        for r in rows
    ]
