import json
import threading
from contextlib import asynccontextmanager
from typing import Annotated, Literal
from zoneinfo import available_timezones

from fastapi import Depends, FastAPI
from pydantic import AfterValidator, Field

from . import auth, backup, bible, books, care, daily, db, events, focus, food, goals, google, oura, planning, reminders, travel, undo, weather
from .common import Body, Title, hidden_tabs, save_setting, setting, today


def _timezone(name: str) -> str:
    if name not in available_timezones():
        raise ValueError(f"Unknown time zone: {name!r}. Example: America/New_York")
    return name


def prepare() -> None:
    """Bring the data up to date and fill in what a new board starts with. The iPad app uses this too."""
    db.migrate()
    bible.balance_older_plans()
    with db.tx() as conn:
        if setting(conn, "timezone") is None:
            # Starting values only: the laptop's browser keeps the time zone current from here on.
            save_setting(conn, "timezone", "America/New_York")
            save_setting(conn, "display_name", "")  # the welcome asks
            save_setting(conn, "welcome", "yes")  # only a brand new board says hello
    travel.airports()  # load now so the first request is fast


@asynccontextmanager
async def lifespan(_: FastAPI):
    prepare()
    auth.init()
    stop = threading.Event()
    threading.Thread(target=oura.keep_checking, args=[stop], daemon=True).start()
    yield
    stop.set()


# The built-in API docs page is off because it loads scripts from an outside site.
app = FastAPI(title="Mom Board", lifespan=lifespan, openapi_url=None)
app.include_router(auth.router)
for module in (events, google, reminders, bible, daily, focus, care, planning, goals, food, oura, travel, weather, books, undo, backup):
    app.include_router(module.router, dependencies=[Depends(auth.require_login)])


# Home and Settings can't be switched off.
Tab = Literal["daily", "oura", "calendar", "planner", "goals", "weather", "bible", "books", "care", "meals", "travel"]


class Settings(Body):
    display_name: Title | None = None
    timezone: Annotated[str, AfterValidator(_timezone)] | None = None
    hidden: set[Tab] | None = None
    avoid: list[Title] | None = Field(None, max_length=60, description="Foods the Meals tab warns about")
    welcome: Literal[False] | None = None  # put away once answered, for good


def _settings(conn) -> dict:
    return {"display_name": setting(conn, "display_name"), "timezone": setting(conn, "timezone"), "today": today(conn),
            "hidden": hidden_tabs(conn), "avoid": json.loads(setting(conn, "avoid") or "[]"),
            "welcome": setting(conn, "welcome") == "yes"}


@app.get("/api/settings", tags=["settings"], dependencies=[Depends(auth.require_login)])
def get_settings():
    with db.tx(write=False) as conn:
        return _settings(conn)


@app.patch("/api/settings", tags=["settings"], dependencies=[Depends(auth.require_login)])
def change_settings(body: Settings):
    with db.tx() as conn:
        for key, value in body.model_dump(exclude_none=True, include={"display_name", "timezone"}).items():
            save_setting(conn, key, value)
        if body.hidden is not None:
            save_setting(conn, "hidden_tabs", json.dumps(sorted(body.hidden)))
        if body.avoid is not None:
            save_setting(conn, "avoid", json.dumps(body.avoid))
        if body.welcome is False:
            save_setting(conn, "welcome", None)
        return _settings(conn)


@app.get("/api/health", tags=["settings"])
def health():
    with db.tx(write=False) as conn:
        conn.execute("SELECT 1 FROM settings")
    return {"ok": True}
