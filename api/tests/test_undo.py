import json
import sqlite3
import time

import pytest


def dump(tmp_path):
    """Every row of every table, apart from the undo list itself."""
    conn = sqlite3.connect(next(tmp_path.glob("*.db")))
    names = [n for (n,) in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'") if n not in ("undo", "sessions")]
    return {n: sorted(map(repr, conn.execute(f"SELECT * FROM {n}"))) for n in names}


@pytest.fixture
def full(api):
    def post(path, **body):
        r = api.post(f"/api{path}", json=body)
        assert r.status_code < 300, (path, r.text)
        return r.json() if r.content else None

    post("/events", title="Class", start="2027-01-04T09:00", end="2027-01-04T10:00", recurrence={"freq": "weekly"})
    api.delete("/api/events/1/occurrences/2027-01-11T09:00:00")
    post("/bible/plans/year", start_date="2027-01-01", reading_order="canonical")
    post("/bible/plans/1/mark", reading_ids=[1, 2])
    post("/bible/notes", book="John", body="Light")
    post("/travel/trips", name="Greece", start_date="2027-03-01", end_date="2027-03-20")
    post("/travel/flights", trip_id=1, origin="ATL", destination="ATH", departs_local="2027-03-01T18:00", arrives_local="2027-03-02T10:00")
    post("/stores", name="Kroger")
    post("/groceries/items", name="Milk", store_id=1)
    post("/groceries/items/1/check", checked=True)
    post("/meals", name="Tacos", ingredients=[{"name": "Beef"}, {"name": "Salsa"}])
    post("/meal-plan", day="2027-01-02", slot="dinner", meal_id=1)
    post("/habits", name="Walk")
    api.put("/api/habits/1/days/2027-01-01", json={"taken": 1})
    post("/todos", title="Post office", due="2027-01-03")
    return api


@pytest.mark.parametrize("path", [
    "/events/1", "/events/1/occurrences/2027-01-18T09:00:00", "/events/1/occurrences/2027-01-11T09:00:00",
    "/bible/plans/1", "/bible/notes/1", "/travel/trips/1", "/travel/flights/1", "/stores/1", "/groceries/items/1",
    "/meals/1", "/meal-plan/1", "/habits/1", "/todos/1",
])
def test_undo_puts_everything_back(full, tmp_path, path):
    before = dump(tmp_path)
    gone = full.delete(f"/api{path}").json()
    assert gone["label"] and (dump(tmp_path) != before or path.endswith("11T09:00:00"))
    assert full.post(f"/api/undo/{gone['undo']}").status_code == 204
    assert dump(tmp_path) == before
    assert full.post(f"/api/undo/{gone['undo']}").status_code == 404  # only once


def test_undo_clearing_the_cart(full, tmp_path):
    before = dump(tmp_path)
    gone = full.post("/api/groceries/clear-checked").json()
    assert full.get("/api/groceries").json()["items"] == []
    full.post(f"/api/undo/{gone['undo']}")
    assert dump(tmp_path) == before
    full.delete("/api/groceries/items/1")
    assert full.post("/api/groceries/clear-checked").json()["undo"] is None  # nothing to clear


def test_undo_never_overwrites_something_newer(full, tmp_path):
    gone = full.delete("/api/todos/1").json()
    full.post("/api/todos", json={"title": "Newer"})
    before = dump(tmp_path)
    assert full.post(f"/api/undo/{gone['undo']}").status_code == 409
    assert dump(tmp_path) == before


def test_undo_runs_out_and_needs_the_password(full, anon, monkeypatch):
    gone = full.delete("/api/todos/1").json()
    now = time.time()
    monkeypatch.setattr("app.undo.time.time", lambda: now + 601)
    assert full.post(f"/api/undo/{gone['undo']}").status_code == 404
    anon.cookies.clear()
    assert anon.post("/api/undo/x").status_code == 401


def test_adding_to_a_note_keeps_what_is_there(api):
    url = "/api/daily/2027-01-01"
    api.patch(url, json={"note": "First", "water": 2})
    d = api.post(url + "/note", json={"text": "Second"}).json()
    assert (d["note"], d["water"]) == ("First\n\nSecond", 2)
    assert api.post(url + "/note", json={"text": ""}).status_code == 422
    assert api.post("/api/daily/2027-01-02/note", json={"text": "x"}).status_code == 422
