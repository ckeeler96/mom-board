"""Books: what she's reading, wants to read and has finished, with notes, a rating and a goal for each year."""
import base64
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Response
from pydantic import Field, StringConstraints

from . import db, library, undo
from .common import Body, Text, Title, get_or_404, today

router = APIRouter(prefix="/api/books", tags=["books"])


class BookIn(Body):
    title: Title
    author: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""
    status: Literal["want", "reading", "finished"] = "reading"
    finished_on: date | None = Field(None, description="Only for a finished book. Left out: today")
    rating: int | None = Field(None, ge=1, le=5)
    notes: Text = ""
    # From a lookup. Left out: stays as it is, and a book that was typed in gets looked up by itself.
    work_key: Annotated[str, StringConstraints(pattern=r"^/works/OL\d{1,12}W$")] | None = None
    cover_id: int | None = Field(None, ge=1, le=10**12)


class GoalIn(Body):
    books: int | None = Field(ge=1, le=1000, description="null: no goal for that year")


def _values(conn, body: BookIn) -> dict:
    now = today(conn)
    finished = (body.finished_on or now) if body.status == "finished" else None
    if finished and finished > now:
        raise HTTPException(422, "The day you finished can't be in the future")
    values = body.model_dump(exclude={"work_key", "cover_id"}) | {"finished_on": finished and finished.isoformat()}
    if {"work_key", "cover_id"} & body.model_fields_set:
        values |= {"work_key": body.work_key, "cover_id": body.cover_id, "lookup": "done"}
    return values


# Without the picture itself, which has its own address.
_BOOKS = ("SELECT b.id, b.title, b.author, b.status, b.finished_on, b.rating, b.notes, b.work_key, b.cover_id, b.lookup,"
          " EXISTS (SELECT 1 FROM book_covers c WHERE c.book_id = b.id AND c.cover_id = b.cover_id) AS has_cover FROM books b")


def _book(conn, book_id: int) -> dict:
    get_or_404(conn, "books", book_id)
    row = dict(conn.execute(f"{_BOOKS} WHERE b.id = ?", [book_id]).fetchone())
    return row | {"has_cover": bool(row["has_cover"])}


def _unreachable(error: library.Unreachable) -> HTTPException:
    return HTTPException(503, "There's no internet connection right now." if error.problem == "offline"
                         else "Open Library isn't answering right now.")


@router.get("")
def books():
    """Every book, the latest finished first, and the goal of each year that has one."""
    with db.tx(write=False) as conn:
        rows = conn.execute(f"{_BOOKS} ORDER BY b.finished_on IS NULL, b.finished_on DESC, b.id DESC")
        return {
            "books": [dict(r) | {"has_cover": bool(r["has_cover"])} for r in rows],
            "lookup": library.status(conn),
            "goals": {r["year"]: r["books"] for r in conn.execute("SELECT * FROM book_goals")},
        }


@router.post("", status_code=201)
def add_book(body: BookIn):
    with db.tx() as conn:
        return _book(conn, db.insert(conn, "books", _values(conn, body)))


@router.get("/lookup")
def look_up(title: Title, author: Annotated[str, Query(max_length=200)] = ""):
    """Matches from Open Library, for her to choose from."""
    if not library.enabled():
        raise HTTPException(503, "Looking books up is turned off in the board's .env file.")
    try:
        return library.search(title, author)
    except library.Unreachable as error:
        raise _unreachable(error) from None


def _picture(image: bytes | None) -> Response:
    if image is None:
        raise HTTPException(404, "No cover")
    return Response(image, media_type="image/jpeg")


@router.get("/covers/{cover_id}")
def cover_to_choose(cover_id: Annotated[int, Path(ge=1, le=10**12)]):
    if not library.enabled():
        raise HTTPException(404, "No cover")
    try:
        return _picture(library.cover(cover_id))
    except library.Unreachable as error:
        raise _unreachable(error) from None


@router.get("/{book_id}/cover")
def saved_cover(book_id: int):
    with db.tx(write=False) as conn:
        row = conn.execute("SELECT image FROM book_covers WHERE book_id = ?", [book_id]).fetchone()
    return _picture(row and base64.b64decode(row["image"]))


@router.put("/goals/{year}", status_code=204)
def set_goal(year: Annotated[int, Path(ge=1900, le=2200)], body: GoalIn):
    with db.tx() as conn:
        conn.execute("DELETE FROM book_goals WHERE year = ?", [year])
        if body.books:
            db.insert(conn, "book_goals", {"year": year, "books": body.books})


@router.put("/{book_id}")
def change_book(book_id: int, body: BookIn):
    with db.tx() as conn:
        old = get_or_404(conn, "books", book_id)
        values = _values(conn, body)
        if "lookup" not in values and not old["work_key"] and (old["title"], old["author"]) != (body.title, body.author):
            values["lookup"] = "wanted"  # a corrected spelling may be found this time
        db.update(conn, "books", book_id, values)
        return _book(conn, book_id)


@router.delete("/{book_id}")
def delete_book(book_id: int):
    with db.tx() as conn:
        get_or_404(conn, "books", book_id)
        return undo.remove(conn, "books", "id = ?", [book_id])
