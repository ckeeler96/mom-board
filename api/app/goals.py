"""Goals with a photo, vision boards, and challenges that run for a set number of days."""
import base64
import binascii
from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import AfterValidator, Field, StringConstraints

from . import db, undo
from .common import Body, Text, Title, get_or_404, today

router = APIRouter(prefix="/api", tags=["goals"])
BIGGEST_PICTURE = 3_000_000
Area = Literal["faith", "health", "people", "home", "work", "learning", "fun"]


def _jpeg(text: str) -> str:
    """The page shrinks each picture and turns it into a JPEG before sending it."""
    try:
        picture = base64.b64decode(text, validate=True)
    except binascii.Error:
        raise ValueError("That picture didn't arrive in one piece") from None
    if not picture.startswith(b"\xff\xd8\xff") or len(picture) > BIGGEST_PICTURE:
        raise ValueError("That picture can't be used")
    return text


Picture = Annotated[str, AfterValidator(_jpeg)]


class GoalIn(Body):
    title: Title
    area: Area = "fun"
    why: Text = ""
    due: date | None = None
    target: float | None = Field(None, gt=0, le=1e9, description="For a goal with a number, such as 500 miles")
    current: float = Field(0, ge=0, le=1e9)
    unit: Annotated[str, StringConstraints(strip_whitespace=True, max_length=30)] = ""


class Progress(Body):
    current: float = Field(ge=0, le=1e9)


class Done(Body):
    done: bool


class StepIn(Body):
    title: Title


class PictureIn(Body):
    image: Picture


class Named(Body):
    name: Title


class PinIn(Body):
    text: Text = Field("", max_length=500)
    image: Picture | None = None


class PinText(Body):
    text: Text = Field("", max_length=500)


class Order(Body):
    ids: list[int] = Field(min_length=1, max_length=500)


class ChallengeIn(Body):
    name: Title
    start: date
    days: int = Field(ge=2, le=400)
    tasks: list[Title] = Field(min_length=1, max_length=12)


class ChallengeChange(Body):
    name: Title | None = None
    start: date | None = None


def _image(row) -> Response:
    if row is None or row["image"] is None:
        raise HTTPException(404, "No picture")
    return Response(base64.b64decode(row["image"]), media_type="image/jpeg")


# ---------- Goals ----------

# The photo has its own address; `photo` changes whenever it does.
_GOALS = "SELECT g.*, (SELECT version FROM goal_photos p WHERE p.goal_id = g.id) AS photo FROM goals g"


def _goal(conn, goal_id: int) -> dict:
    get_or_404(conn, "goals", goal_id)
    return _with_steps(conn, conn.execute(f"{_GOALS} WHERE g.id = ?", [goal_id]).fetchone())


def _with_steps(conn, row) -> dict:
    steps = [dict(s) for s in conn.execute("SELECT id, title, done FROM goal_steps WHERE goal_id = ? ORDER BY id", [row["id"]])]
    if row["done_on"]:
        share = 1.0
    elif row["target"]:
        share = min(1.0, row["current"] / row["target"])
    else:
        share = sum(s["done"] for s in steps) / len(steps) if steps else None
    return {**dict(row), "steps": [s | {"done": bool(s["done"])} for s in steps], "share": share}


@router.get("/goals")
def list_goals():
    """Open goals, the soonest first, then finished ones, the latest first."""
    with db.tx(write=False) as conn:
        rows = conn.execute(f"{_GOALS} WHERE done_on IS NULL ORDER BY due IS NULL, due, id").fetchall()
        rows += conn.execute(f"{_GOALS} WHERE done_on IS NOT NULL ORDER BY done_on DESC, id DESC").fetchall()
        return [_with_steps(conn, r) for r in rows]


@router.post("/goals", status_code=201)
def create_goal(body: GoalIn):
    with db.tx() as conn:
        return _goal(conn, db.insert(conn, "goals", body.model_dump(mode="json")))


@router.put("/goals/{goal_id}")
def replace_goal(goal_id: int, body: GoalIn):
    with db.tx() as conn:
        get_or_404(conn, "goals", goal_id)
        db.update(conn, "goals", goal_id, body.model_dump(mode="json"))
        return _goal(conn, goal_id)


@router.delete("/goals/{goal_id}")
def delete_goal(goal_id: int):
    with db.tx() as conn:
        get_or_404(conn, "goals", goal_id)
        return undo.remove(conn, "goals", "id = ?", [goal_id])


@router.post("/goals/{goal_id}/progress")
def set_progress(goal_id: int, body: Progress):
    with db.tx() as conn:
        get_or_404(conn, "goals", goal_id)
        db.update(conn, "goals", goal_id, {"current": body.current})
        return _goal(conn, goal_id)


@router.post("/goals/{goal_id}/done")
def finish_goal(goal_id: int, body: Done):
    with db.tx() as conn:
        get_or_404(conn, "goals", goal_id)
        db.update(conn, "goals", goal_id, {"done_on": today(conn).isoformat() if body.done else None})
        return _goal(conn, goal_id)


@router.post("/goals/{goal_id}/steps", status_code=201)
def add_step(goal_id: int, body: StepIn):
    with db.tx() as conn:
        get_or_404(conn, "goals", goal_id)
        db.insert(conn, "goal_steps", {"goal_id": goal_id, "title": body.title, "done": 0})
        return _goal(conn, goal_id)


@router.post("/goal-steps/{step_id}/done")
def finish_step(step_id: int, body: Done):
    with db.tx() as conn:
        step = get_or_404(conn, "goal_steps", step_id)
        db.update(conn, "goal_steps", step_id, {"done": int(body.done)})
        return _goal(conn, step["goal_id"])


@router.delete("/goal-steps/{step_id}")
def delete_step(step_id: int):
    with db.tx() as conn:
        get_or_404(conn, "goal_steps", step_id)
        return undo.remove(conn, "goal_steps", "id = ?", [step_id])


@router.get("/goals/{goal_id}/photo")
def goal_photo(goal_id: int):
    with db.tx(write=False) as conn:
        return _image(conn.execute("SELECT image FROM goal_photos WHERE goal_id = ?", [goal_id]).fetchone())


@router.put("/goals/{goal_id}/photo", status_code=204)
def set_goal_photo(goal_id: int, body: PictureIn):
    with db.tx() as conn:
        get_or_404(conn, "goals", goal_id)
        conn.execute(
            """INSERT INTO goal_photos VALUES (?, 1, ?)
               ON CONFLICT (goal_id) DO UPDATE SET version = version + 1, image = excluded.image""", [goal_id, body.image])


@router.delete("/goals/{goal_id}/photo")
def remove_goal_photo(goal_id: int):
    with db.tx() as conn:
        get_or_404(conn, "goals", goal_id)
        return undo.remove(conn, "goal_photos", "goal_id = ?", [goal_id], "Photo removed")


# ---------- Vision boards ----------


def _board(conn, row) -> dict:
    return {**dict(row), "pins": [dict(p) | {"has_image": bool(p["has_image"])} for p in conn.execute(
        "SELECT id, text, image IS NOT NULL AS has_image FROM board_pins WHERE vision_board_id = ? ORDER BY position, id", [row["id"]])]}


@router.get("/boards")
def list_boards():
    with db.tx(write=False) as conn:
        return [_board(conn, r) for r in conn.execute("SELECT * FROM vision_boards ORDER BY id").fetchall()]


@router.post("/boards", status_code=201)
def create_board(body: Named):
    with db.tx() as conn:
        return _board(conn, get_or_404(conn, "vision_boards", db.insert(conn, "vision_boards", body.model_dump())))


@router.put("/boards/{board_id}")
def rename_board(board_id: int, body: Named):
    with db.tx() as conn:
        get_or_404(conn, "vision_boards", board_id)
        db.update(conn, "vision_boards", board_id, body.model_dump())
        return _board(conn, get_or_404(conn, "vision_boards", board_id))


@router.delete("/boards/{board_id}")
def delete_board(board_id: int):
    with db.tx() as conn:
        get_or_404(conn, "vision_boards", board_id)
        return undo.remove(conn, "vision_boards", "id = ?", [board_id])


@router.post("/boards/{board_id}/pins", status_code=201)
def add_pin(board_id: int, body: PinIn):
    if not body.text.strip() and not body.image:
        raise HTTPException(422, "Add a picture or some words")
    with db.tx() as conn:
        board = get_or_404(conn, "vision_boards", board_id)
        last = conn.execute("SELECT COALESCE(MAX(position), 0) FROM board_pins WHERE vision_board_id = ?", [board_id]).fetchone()[0]
        db.insert(conn, "board_pins", {"vision_board_id": board_id, "text": body.text.strip(), "image": body.image, "position": last + 1})
        return _board(conn, board)


@router.put("/boards/{board_id}/order", status_code=204)
def order_pins(board_id: int, body: Order):
    with db.tx() as conn:
        get_or_404(conn, "vision_boards", board_id)
        known = {r["id"] for r in conn.execute("SELECT id FROM board_pins WHERE vision_board_id = ?", [board_id])}
        if set(body.ids) != known or len(body.ids) != len(known):
            raise HTTPException(409, "This board has changed. Try that again.")
        for position, pin_id in enumerate(body.ids, start=1):
            db.update(conn, "board_pins", pin_id, {"position": position})


@router.put("/pins/{pin_id}", status_code=204)
def change_pin(pin_id: int, body: PinText):
    with db.tx() as conn:
        pin = get_or_404(conn, "board_pins", pin_id)
        if not body.text.strip() and pin["image"] is None:
            raise HTTPException(422, "Add some words")
        db.update(conn, "board_pins", pin_id, {"text": body.text.strip()})


@router.delete("/pins/{pin_id}")
def delete_pin(pin_id: int):
    with db.tx() as conn:
        get_or_404(conn, "board_pins", pin_id)
        return undo.remove(conn, "board_pins", "id = ?", [pin_id], "Taken off the board")


@router.get("/pins/{pin_id}/image")
def pin_image(pin_id: int):
    with db.tx(write=False) as conn:
        return _image(conn.execute("SELECT image FROM board_pins WHERE id = ?", [pin_id]).fetchone())


# ---------- Challenges ----------


def _challenge(conn, row) -> dict:
    now = today(conn)
    start = date.fromisoformat(row["start"])
    tasks = [dict(t) for t in conn.execute("SELECT id, name FROM challenge_tasks WHERE challenge_id = ? ORDER BY id", [row["id"]])]
    log: dict[str, set[int]] = {}
    for r in conn.execute("SELECT l.* FROM challenge_log l JOIN challenge_tasks t ON t.id = l.task_id WHERE t.challenge_id = ?", [row["id"]]):
        log.setdefault(r["day"], set()).add(r["task_id"])
    days = []
    for n in range(row["days"]):
        day = start + timedelta(days=n)
        ticked = log.get(day.isoformat(), set())
        days.append({"day": day, "ticked": sorted(ticked), "done": len(ticked) == len(tasks)})
    streak = 0
    for d in reversed([d for d in days if d["day"] <= now]):
        if d["done"]:
            streak += 1
        elif d["day"] != now:  # today isn't over yet
            break
    return {
        **dict(row), "tasks": tasks, "log": days, "done": sum(d["done"] for d in days), "streak": streak,
        "missed": [d["day"] for d in days if d["day"] < now and not d["done"]],
        "finished": all(d["done"] for d in days), "over": days[-1]["day"] < now,
    }


@router.get("/challenges")
def list_challenges():
    """The ones going on, then those that are over or finished, the latest first."""
    with db.tx(write=False) as conn:
        found = [_challenge(conn, r) for r in conn.execute("SELECT * FROM challenges ORDER BY start DESC, id DESC").fetchall()]
        return sorted(found, key=lambda c: c["finished"] or c["over"])


@router.post("/challenges", status_code=201)
def create_challenge(body: ChallengeIn):
    with db.tx() as conn:
        challenge_id = db.insert(conn, "challenges", {"name": body.name, "start": body.start.isoformat(), "days": body.days})
        for name in body.tasks:
            db.insert(conn, "challenge_tasks", {"challenge_id": challenge_id, "name": name})
        return _challenge(conn, get_or_404(conn, "challenges", challenge_id))


@router.patch("/challenges/{challenge_id}")
def change_challenge(challenge_id: int, body: ChallengeChange):
    """A new start date is how a challenge starts over. What was ticked before is kept, and Undo brings the old date back."""
    with db.tx() as conn:
        old = get_or_404(conn, "challenges", challenge_id)
        values = body.model_dump(mode="json", exclude_none=True)
        if values:
            db.update(conn, "challenges", challenge_id, values)
        changed = _challenge(conn, get_or_404(conn, "challenges", challenge_id))
        if values.get("start", old["start"]) != old["start"]:
            changed |= undo.changed(conn, "challenges", challenge_id, {"start": old["start"]}, f"“{changed['name']}” starts over")
        return changed


@router.delete("/challenges/{challenge_id}")
def delete_challenge(challenge_id: int):
    with db.tx() as conn:
        get_or_404(conn, "challenges", challenge_id)
        return undo.remove(conn, "challenges", "id = ?", [challenge_id])


@router.put("/challenge-tasks/{task_id}/days/{day}", status_code=204)
def tick(task_id: int, day: date, body: Done):
    with db.tx() as conn:
        task = get_or_404(conn, "challenge_tasks", task_id)
        challenge = get_or_404(conn, "challenges", task["challenge_id"])
        start = date.fromisoformat(challenge["start"])
        if day > today(conn) or not start <= day < start + timedelta(days=challenge["days"]):
            raise HTTPException(422, "That day isn't part of the challenge yet" if day > today(conn) else "That day isn't part of the challenge")
        if body.done:
            conn.execute("INSERT OR IGNORE INTO challenge_log VALUES (?, ?)", [task_id, day.isoformat()])
        else:
            conn.execute("DELETE FROM challenge_log WHERE task_id = ? AND day = ?", [task_id, day.isoformat()])
