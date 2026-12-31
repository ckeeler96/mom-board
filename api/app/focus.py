"""Time spent focusing. The timer itself runs in the browser; finished time is kept here."""
from datetime import date

from fastapi import APIRouter, HTTPException
from pydantic import Field

from . import db, undo
from .common import Body, Text, get_or_404, today

router = APIRouter(prefix="/api/focus", tags=["focus"])


class Session(Body):
    key: str = Field(min_length=8, max_length=60, description="Made up by the browser, so sending twice counts once")
    day: date
    minutes: int = Field(ge=1, le=600)
    title: Text = Field("", max_length=200)


@router.get("/{day}")
def get_day(day: date):
    with db.tx(write=False) as conn:
        rows = conn.execute("SELECT id, title, minutes FROM focus_sessions WHERE day = ? ORDER BY id", [day.isoformat()]).fetchall()
        return {"minutes": sum(r["minutes"] for r in rows), "sessions": [dict(r) for r in rows]}


@router.post("", status_code=204)
def add(body: Session):
    with db.tx() as conn:
        if body.day > today(conn):
            raise HTTPException(422, "That day hasn't happened yet")
        conn.execute("INSERT OR IGNORE INTO focus_sessions (key, day, title, minutes) VALUES (?, ?, ?, ?)",
                     [body.key, body.day.isoformat(), body.title.strip(), body.minutes])


@router.delete("/{session_id}")
def delete(session_id: int):
    with db.tx() as conn:
        get_or_404(conn, "focus_sessions", session_id)
        return undo.remove(conn, "focus_sessions", "id = ?", [session_id], "Deleted that focus time")
