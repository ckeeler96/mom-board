"""Looks books up in Open Library (openlibrary.org), the Internet Archive's free catalog.

Only a title and author go out. Covers are kept in the board's own data, so they show without internet
and are part of every backup. A book added while offline is looked up once the internet is back.
"""
import base64
import logging
import os
import re
import threading
import time
import unicodedata

import httpx

from . import db

SEARCH_URL = "https://openlibrary.org/search.json"
COVER_URL = "https://covers.openlibrary.org/b/id/{}-M.jpg"
SEARCH_GAP = 1.0  # Open Library asks for at most one request a second
RETRY_SECONDS = {"offline": 20, "service": 300}
MOST_COVERS, BIGGEST_COVER = 60, 2_000_000

log = logging.getLogger("uvicorn.error")
_turn, _working = threading.Lock(), threading.Lock()
_state: dict = {"asked": 0.0, "problem": None, "tried": 0.0}
_covers: dict[int, bytes] = {}  # seen in search results; saved with the book if she picks it


class Unreachable(Exception):
    """problem: "offline" when no address could even be looked up, or "service" when only Open Library is failing."""

    def __init__(self, problem: str):
        self.problem = problem


def enabled() -> bool:
    return os.environ.get("BOOK_LOOKUP", "true").lower() == "true"


def _get(url: str, **options) -> httpx.Response | None:
    try:
        response = httpx.get(url, timeout=15, follow_redirects=True, headers={"User-Agent": "personal-dashboard"}, **options)
        if response.status_code != 404:
            response.raise_for_status()
    except httpx.HTTPError as error:
        # A failed address lookup (a negative number in the message) is what no internet looks like in here.
        problem = "offline" if isinstance(error, httpx.ConnectError) and re.search(r"Errno -\d", str(error)) else "service"
        log.warning("Book lookup failed (%s): %s", problem, type(error).__name__)
        _state.update(problem=problem, tried=time.monotonic())
        raise Unreachable(problem) from None
    _state["problem"] = None
    return response if response.status_code != 404 else None


def plain(text: str) -> str:
    """For comparing: no capitals, accents, punctuation or leading "The"."""
    letters = unicodedata.normalize("NFKD", text.lower()).encode("ascii", "ignore").decode()
    return re.sub(r"^(the|an?) ", "", re.sub(r"[^a-z0-9]+", " ", letters.replace("'", "")).strip())


def search(title: str, author: str = "") -> list[dict]:
    """Up to 8 books, best first, one per title and author."""
    # Punctuation means something to the search itself, so only words are sent.
    words = " ".join(re.sub(r"[^\w'’-]+", " ", f"{title} {author}").split())
    if len(words) < 3:
        return []
    with _turn:
        time.sleep(max(0.0, _state["asked"] + SEARCH_GAP - time.monotonic()))
        try:
            response = _get(SEARCH_URL, params={
                "q": words, "limit": 20, "fields": "key,title,author_name,cover_i,first_publish_year,edition_count"})
        finally:
            _state["asked"] = time.monotonic()
    try:
        found = {}
        for d in response.json()["docs"] if response else []:
            book = {
                "work_key": d["key"], "title": d["title"][:200], "author": (d.get("author_name") or [""])[0][:200],
                "year": d.get("first_publish_year"), "cover_id": d.get("cover_i") if (d.get("cover_i") or 0) > 0 else None,
                "editions": d.get("edition_count") or 0,
            }
            if re.fullmatch(r"/works/OL\d+W", book["work_key"]):
                same = found.setdefault((plain(book["title"]), plain(book["author"])), book)
                if not same["cover_id"] and book["cover_id"]:
                    found[plain(book["title"]), plain(book["author"])] = book
    except (ValueError, TypeError, KeyError, AttributeError):
        _state.update(problem="service", tried=time.monotonic())
        raise Unreachable("service") from None
    return list(found.values())[:8]


def cover(cover_id: int) -> bytes | None:
    """The picture, or None if there isn't one."""
    if cover_id not in _covers:
        response = _get(COVER_URL.format(cover_id), params={"default": "false"})
        if not response or not response.content.startswith(b"\xff\xd8") or len(response.content) > BIGGEST_COVER:
            return None
        while len(_covers) >= MOST_COVERS:
            _covers.pop(next(iter(_covers)), None)
        _covers[cover_id] = response.content
    return _covers.get(cover_id)


def certain(title: str, author: str) -> dict | None:
    """The one book this must be. With several authors to choose from, or none, that's for her to say."""
    exact = [b for b in search(title, author) if plain(b["title"]) == plain(title) and plain(title)]
    if author:
        last_name = plain(author).split()[-1:]
        exact = [b for b in exact if last_name and last_name[0] in plain(b["author"]).split()]
    return exact[0] if len({plain(b["author"]) for b in exact}) == 1 else None


# Books still to look up, and covers still to fetch.
_WAITING = "SELECT * FROM books WHERE lookup = 'wanted'"
_NO_PICTURE = ("SELECT b.* FROM books b WHERE b.cover_id IS NOT NULL"
               " AND NOT EXISTS (SELECT 1 FROM book_covers c WHERE c.book_id = b.id AND c.cover_id = b.cover_id)")


def _next(query: str) -> dict | None:
    with db.tx(write=False) as conn:
        row = conn.execute(f"{query} ORDER BY id DESC LIMIT 1").fetchone()
        return row and dict(row)


def _work() -> None:
    try:
        while book := _next(_WAITING):
            match = certain(book["title"], book["author"])
            with db.tx() as conn:  # unless she changed it meanwhile
                conn.execute(
                    "UPDATE books SET lookup = ?, work_key = ?, cover_id = ?, author = CASE author WHEN '' THEN ? ELSE author END"
                    " WHERE id = ? AND lookup = 'wanted' AND title = ? AND author = ?",
                    ["done" if match else "unsure", match and match["work_key"], match and match["cover_id"],
                     match["author"] if match else "", book["id"], book["title"], book["author"]])
        while book := _next(_NO_PICTURE):
            picture = cover(book["cover_id"])
            with db.tx() as conn:
                if picture is None:
                    conn.execute("UPDATE books SET cover_id = NULL WHERE id = ? AND cover_id = ?", [book["id"], book["cover_id"]])
                elif conn.execute("SELECT 1 FROM books WHERE id = ?", [book["id"]]).fetchone():
                    # As text, so that a deleted book's cover can be kept for Undo.
                    conn.execute("INSERT OR REPLACE INTO book_covers VALUES (?, ?, ?)",
                                 [book["id"], book["cover_id"], base64.b64encode(picture).decode()])
    except Unreachable:
        pass  # tried again later
    finally:
        _working.release()


def status(conn) -> dict:
    """How many books still wait for the internet. Starts on them in the background if it's time to."""
    waiting = 0
    if enabled():
        waiting = sum(conn.execute(f"SELECT count(*) FROM ({query})").fetchone()[0] for query in (_WAITING, _NO_PICTURE))
    problem = _state["problem"]
    rested = not problem or time.monotonic() - _state["tried"] > RETRY_SECONDS[problem]
    if waiting and rested and _working.acquire(blocking=False):
        threading.Thread(target=_work, daemon=True).start()
    return {"enabled": enabled(), "waiting": waiting, "checking": _working.locked(), "problem": problem if waiting else None}
