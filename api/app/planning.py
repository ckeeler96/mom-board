"""Projects, which are groups of ordinary to-dos, and the look back at a whole year."""
from collections import Counter
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Path

from . import db, events, travel, undo
from .common import Body, Text, Title, get_or_404, today

router = APIRouter(prefix="/api", tags=["planning"])
MILES_PER_KM = 0.621371
GLASSES_PER_GALLON = 16


class ProjectIn(Body):
    name: Title
    notes: Text = ""
    status: Literal["active", "paused", "finished"] = "active"
    due: date | None = None


def _project(conn, row) -> dict:
    todos = [dict(t) for t in conn.execute(
        "SELECT * FROM todos WHERE project_id = ? ORDER BY done_on IS NOT NULL, due IS NULL, due, id", [row["id"]])]
    return {**dict(row), "todos": todos, "done": sum(t["done_on"] is not None for t in todos), "total": len(todos)}


@router.get("/projects")
def list_projects():
    """Each with all its to-dos, the active ones first."""
    with db.tx(write=False) as conn:
        rows = conn.execute("SELECT * FROM projects ORDER BY due IS NULL, due, id").fetchall()
        order = ["active", "paused", "finished"]
        return [_project(conn, r) for r in sorted(rows, key=lambda r: order.index(r["status"]))]


@router.post("/projects", status_code=201)
def create_project(body: ProjectIn):
    with db.tx() as conn:
        return _project(conn, get_or_404(conn, "projects", db.insert(conn, "projects", body.model_dump(mode="json"))))


@router.put("/projects/{project_id}")
def replace_project(project_id: int, body: ProjectIn):
    with db.tx() as conn:
        get_or_404(conn, "projects", project_id)
        db.update(conn, "projects", project_id, body.model_dump(mode="json"))
        return _project(conn, get_or_404(conn, "projects", project_id))


@router.delete("/projects/{project_id}")
def delete_project(project_id: int):
    """Its to-dos stay, as ordinary ones."""
    with db.tx() as conn:
        get_or_404(conn, "projects", project_id)
        return undo.remove(conn, "projects", "id = ?", [project_id])


# ---------- The year in review ----------


@router.get("/recap/{year}")
def recap(year: Annotated[int, Path(ge=1900, le=2199)]):
    """What the year held, counted from what is on the board, up to today."""
    with db.tx(write=False) as conn:
        now = today(conn)
        first, last = f"{year}-01-01", min(f"{year}-12-31", now.isoformat())

        def one(sql: str, *values):
            return conn.execute(sql, [first, last, *values]).fetchone()

        def count(sql: str) -> int:
            return one(sql)[0] or 0

        books = conn.execute("SELECT title, author, rating FROM books WHERE finished_on BETWEEN ? AND ?"
                             " ORDER BY rating DESC, finished_on DESC", [first, last]).fetchall()
        chapters = Counter(r["book"] for r in conn.execute(
            "SELECT book FROM bible_readings WHERE read_on BETWEEN ? AND ?", [first, last]))
        habit = one("SELECT h.name, COUNT(*) AS days FROM habit_log l JOIN habits h ON h.id = l.habit_id"
                    " WHERE l.day BETWEEN ? AND ? AND l.taken >= l.times AND h.kind = 'habit'"
                    " GROUP BY h.id ORDER BY days DESC, h.name LIMIT 1")
        meal = one("SELECT title, COUNT(*) AS times FROM meal_plan WHERE day BETWEEN ? AND ? AND NOT eating_out"
                   " GROUP BY title COLLATE NOCASE ORDER BY times DESC, title LIMIT 1")
        flights = [f for f in travel._flights(conn) if f["status"] == "been" and first <= f["departs_local"][:10] <= last]
        drives = [d for d in travel._drives(conn) if d["status"] == "been" and first <= d["last_day"] <= last]
        trips = [t["name"] for t in travel._trips(conn) if first <= t["start_date"] <= last]
        glasses = count("SELECT SUM(water) FROM days WHERE day BETWEEN ? AND ?")
        # An event that repeats counts once a day it happened; anything still to come isn't counted.
        happened = events.expand(conn, date.fromisoformat(first), date.fromisoformat(last)) if first <= last else []
        return {
            "year": year,
            "so_far": now.year == year,
            "events": sum(first <= e["start"][:10] <= last for e in happened),
            "todos": count("SELECT COUNT(*) FROM todos WHERE done_on BETWEEN ? AND ?"),
            "goals": [r["title"] for r in conn.execute(
                "SELECT title FROM goals WHERE done_on BETWEEN ? AND ? ORDER BY done_on", [first, last])],
            "books": {"count": len(books), "goal": (conn.execute(
                "SELECT books FROM book_goals WHERE year = ?", [year]).fetchone() or [None])[0],
                "favorites": [dict(b) for b in books if b["rating"] and b["rating"] >= 4][:3]},
            "chapters": {"count": sum(chapters.values()), "most": chapters.most_common(1)[0][0] if chapters else None},
            "habits": {"done": count("SELECT COUNT(*) FROM habit_log l JOIN habits h ON h.id = l.habit_id"
                                     " WHERE l.day BETWEEN ? AND ? AND l.taken >= l.times AND h.kind = 'habit'"),
                       "best": dict(habit) if habit else None},
            "water": {"glasses": glasses, "gallons": round(glasses / GLASSES_PER_GALLON)},
            "focus_minutes": count("SELECT SUM(minutes) FROM focus_sessions WHERE day BETWEEN ? AND ?"),
            "notes": count("SELECT COUNT(*) FROM days WHERE day BETWEEN ? AND ? AND TRIM(note) != ''"),
            "great_days": count("SELECT COUNT(*) FROM days WHERE day BETWEEN ? AND ? AND mood = 5"),
            "meals": {"home": count("SELECT COUNT(*) FROM meal_plan WHERE day BETWEEN ? AND ? AND NOT eating_out"),
                      "most": dict(meal) if meal and meal["times"] > 1 else None},
            "travel": {
                "trips": trips, "flights": len(flights), "miles_flown": round(sum(f["distance_km"] for f in flights) * MILES_PER_KM),
                "miles_driven": sum(d["about_miles"] for d in drives),
                "countries": sorted({f[end]["country"] for f in flights for end in ("origin", "destination")}
                                    | {s["country"] for d in drives for s in d["stops"]}),
            },
        }
