import asyncio
import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import backup, db
from app.common import save_setting
from app.main import app, lifespan

from .conftest import PASSWORD


def test_every_data_route_needs_login(anon):
    open_paths = {"/api/login", "/api/logout", "/api/health"}
    checked = 0
    for path, methods in app.openapi()["paths"].items():
        for method in methods:
            if path not in open_paths:
                url = path.replace("{occurrence}", "2027-01-01T00:00:00").replace("{day}", "2027-01-01")
                for name in ("event_id", "plan_id", "note_id", "trip_id", "flight_id", "place_id",
                             "item_id", "store_id", "meal_id", "entry_id", "habit_id", "todo_id", "drive_id"):
                    url = url.replace("{%s}" % name, "1")
                assert anon.request(method, url).status_code == 401, (method, path)
                checked += 1
    assert checked > 30


def test_api_docs_page_is_off(anon):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert anon.get(path).status_code == 404


def test_wrong_password_and_lockout(anon):
    for _ in range(10):
        assert anon.post("/api/login", json={"password": "nope"}).status_code == 401
    assert anon.post("/api/login", json={"password": PASSWORD}).status_code == 429


def test_cookie_flags_and_logout(api):
    cookie = api.post("/api/login", json={"password": PASSWORD}).headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=strict" in cookie
    token = api.cookies["board_session"]
    api.post("/api/logout")
    api.cookies.set("board_session", token)
    assert api.get("/api/settings").status_code == 401


def test_session_survives_restart_but_not_password_change(api, monkeypatch):
    with TestClient(app, cookies=dict(api.cookies)) as again:
        assert again.get("/api/settings").status_code == 200
    monkeypatch.setenv("APP_PASSWORD", "a new password")
    with TestClient(app, cookies=dict(api.cookies)) as again:
        assert again.get("/api/settings").status_code == 401


def test_short_password_stops_startup(env, monkeypatch):
    monkeypatch.setenv("APP_PASSWORD", "short")

    async def start():
        async with lifespan(app):
            pass

    with pytest.raises(SystemExit, match="APP_PASSWORD"):
        asyncio.run(start())


def test_settings(api, clock):
    clock("2027-01-02T03:00")  # still January 1 in New York
    assert api.get("/api/settings").json() == {
        "display_name": "", "timezone": "America/New_York", "today": "2027-01-01", "hidden": [], "avoid": [], "welcome": True}
    changed = api.patch("/api/settings", json={"display_name": "Kate", "timezone": "Europe/Paris"}).json()
    assert changed == {"display_name": "Kate", "timezone": "Europe/Paris", "today": "2027-01-02", "hidden": [], "avoid": [], "welcome": True}
    assert api.patch("/api/settings", json={"timezone": "Mars"}).status_code == 422


def test_foods_to_avoid_are_kept(api):
    assert api.patch("/api/settings", json={"avoid": ["Food one", " Food two "]}).json()["avoid"] == ["Food one", "Food two"]
    assert api.patch("/api/settings", json={"display_name": "Ann"}).json()["avoid"] == ["Food one", "Food two"]
    assert api.patch("/api/settings", json={"avoid": [""]}).status_code == 422
    assert api.patch("/api/settings", json={"avoid": []}).json()["avoid"] == []


def test_welcome_is_only_for_a_new_board_and_only_once(api):
    assert api.patch("/api/settings", json={"welcome": False}).json()["welcome"] is False
    assert api.patch("/api/settings", json={"welcome": True}).status_code == 422
    with TestClient(app) as again:
        again.post("/api/login", json={"password": PASSWORD})
        assert again.get("/api/settings").json()["welcome"] is False


def test_a_board_from_before_the_welcome_never_sees_it(api):
    with db.tx() as conn:
        conn.execute("DELETE FROM settings WHERE key = 'welcome'")
    with TestClient(app) as updated:
        updated.post("/api/login", json={"password": PASSWORD})
        assert updated.get("/api/settings").json()["welcome"] is False


def test_hidden_tabs_keep_their_data_and_leave_the_calendar(api):
    def hide(*tabs):
        reply = api.patch("/api/settings", json={"hidden": list(tabs)})
        assert reply.status_code == 200 and reply.json()["hidden"] == sorted(tabs)
        return {i["type"] for i in api.get("/api/calendar?from=2027-01-01&to=2027-01-31").json()}

    api.post("/api/events", json={"title": "Dentist", "start": "2027-01-04T09:00", "end": "2027-01-04T10:00"})
    api.post("/api/todos", json={"title": "Stamps", "due": "2027-01-05"})
    api.post("/api/travel/trips", json={"name": "Rome", "start_date": "2027-01-10", "end_date": "2027-01-12"})
    assert api.post("/api/bible/plans/year", json={"start_date": "2027-01-01", "reading_order": "canonical"}).status_code == 201
    everything = {"event", "todo", "trip", "reading"}
    assert hide() == everything
    assert hide("bible") == everything - {"reading"}
    assert hide("travel", "bible") == {"event", "todo"}
    assert hide("daily") == everything  # the planner still shows to-dos
    assert hide("daily", "planner") == everything - {"todo"}
    assert hide() == everything
    for wrong in ("home", "settings", "money"):
        assert api.patch("/api/settings", json={"hidden": [wrong]}).status_code == 422


def test_backup_and_restore(api, tmp_path):
    api.post("/api/travel/trips", json={"name": "Keep", "start_date": "2027-02-01", "end_date": "2027-02-02"})
    response = api.get("/api/backup")
    assert "mom-board-2027-01-01.db" in response.headers["content-disposition"]
    copy = tmp_path / "copy.db"
    copy.write_bytes(response.content)
    conn = sqlite3.connect(copy)
    assert conn.execute("SELECT count(*) FROM sessions").fetchone()[0] == 0
    assert conn.execute("SELECT count(*) FROM settings WHERE key = 'password_check'").fetchone()[0] == 0
    conn.close()

    api.delete("/api/travel/trips/1")
    for bad in (b"", b"not a database", response.content[:5000]):
        with pytest.raises(SystemExit):
            backup.restore(bad)
    assert api.get("/api/travel/trips").json() == []
    backup.restore(response.content)
    with TestClient(app) as again:  # backups hold no logins, so sign in afresh
        again.post("/api/login", json={"password": PASSWORD})
        assert [t["name"] for t in again.get("/api/travel/trips").json()] == ["Keep"]


def test_newer_data_is_refused(env):
    conn = db.connect()
    conn.execute("PRAGMA user_version = 999")
    conn.close()
    with pytest.raises(SystemExit):
        db.migrate()


def test_updates_keep_data_and_save_a_copy_first(api, monkeypatch, tmp_path):
    api.post("/api/travel/trips", json={"name": "Keep", "start_date": "2027-02-01", "end_date": "2027-02-02"})
    before = len(db.MIGRATIONS)
    monkeypatch.setattr(db, "MIGRATIONS", [*db.MIGRATIONS, "ALTER TABLE trips ADD COLUMN extra TEXT"])
    db.migrate()
    db.migrate()  # nothing left to do, so no second copy
    with db.tx(write=False) as conn:
        assert tuple(conn.execute("SELECT name, extra FROM trips").fetchone()) == ("Keep", None)
    [saved] = (tmp_path / "before-updates").iterdir()
    copy = sqlite3.connect(saved)
    assert copy.execute("SELECT name FROM trips").fetchone() == ("Keep",)
    assert copy.execute("PRAGMA user_version").fetchone() == (before,)
    copy.close()


def test_only_the_newest_copies_from_updates_are_kept(api, monkeypatch, tmp_path):
    folder = tmp_path / "before-updates"
    folder.mkdir()
    names = [f"mom-board-v{v}-2026-12-{20 + v}-120000.db" for v in range(1, 11)]
    for name in [*names, "something-of-hers.txt"]:
        (folder / name).write_text("x")
    monkeypatch.setattr(db, "MIGRATIONS", [*db.MIGRATIONS, "ALTER TABLE trips ADD COLUMN extra TEXT"])
    db.migrate()
    left = {f.name for f in folder.iterdir()}
    assert len(left) == 6 and "something-of-hers.txt" in left
    assert set(names[:6]).isdisjoint(left) and len(left - set(names)) == 2
