from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app import auth, bible, common, food, google, library, live, oura, reminders, travel, weather
from app.main import app

PASSWORD = "correct horse"


@pytest.fixture
def env(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("APP_PASSWORD", PASSWORD)
    monkeypatch.setenv("LIVE_FLIGHTS", "true")
    auth._failures.clear()
    live._cache.clear()
    library._covers.clear()
    library._state.update(asked=0.0, problem=None, tried=0.0)
    monkeypatch.setattr(library, "SEARCH_GAP", 0)
    monkeypatch.setenv("BOOK_LOOKUP", "false")  # tests that want it turn it on

    def no_network(*args, **kwargs):
        raise AssertionError("Tests must not use the network")

    monkeypatch.setattr(live.httpx, "get", no_network)
    monkeypatch.setattr(oura.httpx, "request", no_network)


@pytest.fixture
def clock(monkeypatch):
    """clock("2027-01-01T18:00") sets the current UTC time."""
    def set_time(text):
        moment = datetime.fromisoformat(text).replace(tzinfo=timezone.utc)
        for module in (common, bible, food, google, oura, reminders, travel, weather):
            monkeypatch.setattr(module, "utcnow", lambda: moment)
    set_time("2027-01-01T18:00")
    return set_time


@pytest.fixture
def anon(env, clock):
    with TestClient(app) as client:
        yield client


@pytest.fixture
def api(anon):
    assert anon.post("/api/login", json={"password": PASSWORD}).status_code == 204
    return anon
