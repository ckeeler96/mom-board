import sqlite3
import time
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from app import db, oura
from app.common import setting

KEYS = {"client_id": "ID", "client_secret": "SECRET"}


class FakeOura:
    """Plays Oura's part: single-use refresh tokens, pages, and trouble on request."""

    def __init__(self):
        self.calls, self.issued, self.access, self.refresh = [], 0, None, None
        self.status = None  # answer every data request with this instead
        self.offline = self.refuse_fields = self.refuse_refresh = False
        self.revoke = 200
        self.data = {
            "daily_sleep": [{"day": "2026-12-31", "score": 80}, {"day": "2027-01-01", "score": 82}],
            "daily_readiness": [{"day": "2027-01-01", "score": 77}],
            "daily_activity": [{"day": "2027-01-01", "score": None, "steps": 1234}],
            "sleep": [
                {"day": "2027-01-01", "type": "long_sleep", "total_sleep_duration": 20000},
                {"day": "2027-01-01", "type": "long_sleep", "total_sleep_duration": 6000},
                {"day": "2027-01-01", "type": "late_nap", "total_sleep_duration": 900},
            ],
        }

    def tokens(self):
        self.issued += 1
        self.access, self.refresh = f"access{self.issued}", f"refresh{self.issued}"
        return httpx.Response(200, json={
            "token_type": "bearer", "access_token": self.access, "refresh_token": self.refresh, "expires_in": 86400})

    def __call__(self, method, url, params=None, headers=None, data=None, timeout=None):
        assert headers["User-Agent"] and timeout
        self.calls.append((method, url, dict(params or {}), data))
        if self.offline:
            raise httpx.ConnectError("offline")
        if url == oura.OAUTH + "token":
            if data["client_secret"] != "SECRET":
                return httpx.Response(400, json={"error": "invalid_client"})
            if data["grant_type"] == "refresh_token":
                if self.refuse_refresh or data["refresh_token"] != self.refresh:
                    return httpx.Response(400, json={"error": "invalid_grant"})
            elif data["code"] != "GOOD":
                return httpx.Response(400, json={"error": "invalid_grant"})
            return self.tokens()
        if url == oura.OAUTH + "revoke":
            return httpx.Response(self.revoke)
        if headers["Authorization"] != f"Bearer {self.access}":
            return httpx.Response(401, json={})
        if self.status:
            return httpx.Response(self.status, json={})
        if self.refuse_fields and "fields" in params:
            return httpx.Response(422, json={})
        rows, page = self.data[url.removeprefix(oura.DATA)], int(params.get("next_token", 0))
        return httpx.Response(200, json={
            "data": rows[page:page + 1], "next_token": str(page + 1) if page + 1 < len(rows) else None})

    def asked(self, kind):
        return [params for _, url, params, _ in self.calls if url == oura.DATA + kind]


@pytest.fixture
def ring(api, monkeypatch):
    fake = FakeOura()
    monkeypatch.setattr(oura.httpx, "request", fake)
    return fake


def start(api, **extra):
    reply = api.post("/api/oura/connect", json={"port": 8080, "app": KEYS, **extra})
    assert reply.status_code == 200
    return {k: v[0] for k, v in parse_qs(urlsplit(reply.json()["url"]).query).items()}


def connect(api):
    return api.post("/api/oura/finish", json={"code": "GOOD", "state": start(api)["state"]})


def day(api, when="2027-01-01"):
    return api.get(f"/api/oura/days/{when}").json()


def test_off_until_connected(api):
    # The network is blocked here, so this also shows that nothing is sent.
    oura.check_if_due()
    assert api.post("/api/oura/check").json() == {
        "app_saved": False, "connected": False, "last_success": None, "problem": None, "days_saved": 0}
    assert day(api) == {"numbers": None, "connected": False, "problem": None, "days_saved": 0}
    assert api.post("/api/oura/connect", json={"port": 8080}).status_code == 422


def test_connect_brings_in_a_month(api, ring):
    sent = start(api)
    assert sent["redirect_uri"] == "http://localhost:8080/oura"
    assert (sent["scope"], sent["client_id"], sent["code_challenge_method"]) == ("daily", "ID", "S256")
    assert "SECRET" not in str(sent)
    status = api.post("/api/oura/finish", json={"code": "GOOD", "state": sent["state"]}).json()
    assert status["connected"] and status["days_saved"] == 2 and status["problem"] is None
    assert day(api)["numbers"] == {
        "day": "2027-01-01", "sleep": 82, "asleep_seconds": 26000, "readiness": 77, "activity": None, "steps": 1234}
    assert day(api, "2026-12-31")["numbers"]["sleep"] == 80  # the second page was fetched too
    assert ring.asked("daily_sleep")[0]["start_date"] == "2026-12-02"
    assert ring.asked("daily_activity")[0]["fields"] == "day,score,steps"
    exchange = next(data for _, url, _, data in ring.calls if url.endswith("token"))
    assert exchange["redirect_uri"] == sent["redirect_uri"] and len(exchange["code_verifier"]) >= 43


def test_secrets_never_reach_the_browser(api, ring):
    replies = connect(api).text + api.get("/api/oura").text + api.get("/api/oura/days/2027-01-01").text
    for secret in ("SECRET", "access1", "refresh1"):
        assert secret not in replies


def test_sign_in_must_be_the_one_started_here_and_works_once(api, ring, monkeypatch):
    state = start(api)["state"]
    assert api.post("/api/oura/finish", json={"code": "GOOD", "state": "other"}).status_code == 422
    assert api.post("/api/oura/finish", json={"code": "GOOD", "state": state}).status_code == 200
    assert api.post("/api/oura/finish", json={"code": "GOOD", "state": state}).status_code == 422
    state = start(api)["state"]
    now = time.time()
    monkeypatch.setattr(oura.time, "time", lambda: now + oura.SIGN_IN_SECONDS + 1)
    assert api.post("/api/oura/finish", json={"code": "GOOD", "state": state}).status_code == 422


def test_bad_code_or_wrong_secret(api, ring):
    state = start(api)["state"]
    assert "didn't accept" in api.post("/api/oura/finish", json={"code": "BAD", "state": state}).json()["detail"]
    state = start(api, app={**KEYS, "client_secret": "WRONG"})["state"]
    assert "Client Secret" in api.post("/api/oura/finish", json={"code": "GOOD", "state": state}).json()["detail"]
    assert api.get("/api/oura").json()["connected"] is False


def test_checks_hourly_and_catches_up_after_time_away(api, ring, clock):
    connect(api)
    before = len(ring.calls)
    clock("2027-01-01T18:59")
    oura.check_if_due()
    assert len(ring.calls) == before
    clock("2027-01-20T18:00")
    oura.check_if_due()
    assert ring.asked("daily_sleep")[-1]["start_date"] == "2026-12-25"
    assert ring.asked("daily_sleep")[-1]["end_date"] == "2027-01-21"


def test_a_hidden_tab_stops_asking_and_misses_nothing(api, ring, clock):
    connect(api)
    before = len(ring.calls)
    api.patch("/api/settings", json={"hidden": ["oura"]})
    clock("2027-01-20T18:00")
    oura.check_if_due()
    assert len(ring.calls) == before
    api.patch("/api/settings", json={"hidden": []})
    oura.check_if_due()
    assert ring.asked("daily_sleep")[-1]["start_date"] == "2026-12-25"


def test_new_scores_replace_old_but_missing_ones_do_not_erase(api, ring):
    connect(api)
    ring.data["daily_sleep"][1]["score"] = 90
    ring.data["daily_readiness"][0]["score"] = None
    api.post("/api/oura/check")
    assert (day(api)["numbers"]["sleep"], day(api)["numbers"]["readiness"]) == (90, 77)


def test_expired_access_is_renewed_and_the_new_token_kept(api, ring, monkeypatch):
    connect(api)
    ring.access = "changed at Oura"  # refused with 401, so the board must renew
    assert api.post("/api/oura/check").json()["problem"] is None
    now = time.time()
    monkeypatch.setattr(oura.time, "time", lambda: now + 90000)  # past its expiry
    assert api.post("/api/oura/check").json()["problem"] is None
    assert ring.issued == 3


def test_ended_connection_says_so_and_keeps_the_days(api, ring):
    connect(api)
    ring.access, ring.refuse_refresh = "gone", True
    status = api.post("/api/oura/check").json()
    assert not status["connected"] and status["app_saved"] and "Connect again" in status["problem"]
    assert day(api)["numbers"]["sleep"] == 82
    ring.refuse_refresh = False
    again = api.post("/api/oura/connect", json={"port": 8080}).json()["url"]  # nothing to type again
    state = parse_qs(urlsplit(again).query)["state"][0]
    status = api.post("/api/oura/finish", json={"code": "GOOD", "state": state}).json()
    assert status["connected"] and status["problem"] is None


@pytest.mark.parametrize("trouble, words", [(500, "trouble"), (429, "trouble"), (403, "membership"), (404, "understand")])
def test_trouble_at_oura_keeps_the_connection(api, ring, trouble, words):
    connect(api)
    ring.status = trouble
    status = api.post("/api/oura/check").json()
    assert status["connected"] and words in status["problem"] and status["last_success"]
    ring.status = None
    assert api.post("/api/oura/check").json()["problem"] is None


def test_offline(api, ring):
    connect(api)
    ring.offline = True
    status = api.post("/api/oura/check").json()
    assert status["connected"] and "Couldn't reach" in status["problem"]


def test_works_if_oura_refuses_the_field_list(api, ring):
    ring.refuse_fields = True
    connect(api)
    assert day(api)["numbers"]["sleep"] == 82


def test_strange_answers_are_reported_not_saved(api, ring):
    ring.data["daily_readiness"] = [{"score": 5}]
    status = connect(api).json()
    assert status["days_saved"] == 0 and "understand" in status["problem"]


def test_disconnect(api, ring):
    connect(api)
    assert api.post("/api/oura/disconnect", json={}).json() == {"cancelled_at_oura": True}
    assert api.get("/api/oura").json() == {
        "app_saved": False, "connected": False, "last_success": None, "problem": None, "days_saved": 2}
    with db.tx(write=False) as conn:
        assert [setting(conn, k) for k in oura.PRIVATE] == [None] * 4
    connect(api)
    ring.revoke = 500
    assert api.post("/api/oura/disconnect", json={"delete_days": True}).json() == {"cancelled_at_oura": False}
    assert api.get("/api/oura").json()["days_saved"] == 0


def test_backup_has_the_days_but_not_the_sign_in(api, ring, tmp_path):
    connect(api)
    copy = tmp_path / "copy.db"
    copy.write_bytes(api.get("/api/backup").content)
    for secret in (b"SECRET", b"access1", b"refresh1"):
        assert secret not in copy.read_bytes()
    conn = sqlite3.connect(copy)
    assert conn.execute("SELECT count(*) FROM oura_days").fetchone()[0] == 2
    assert conn.execute("SELECT count(*) FROM settings WHERE key LIKE 'oura%'").fetchone()[0] == 0
    conn.close()


def test_recent_days(api, ring, clock):
    assert api.get("/api/oura/days").json() == []
    connect(api)
    assert [d["day"] for d in api.get("/api/oura/days").json()] == ["2027-01-01", "2026-12-31"]
    clock("2027-01-30T18:00")
    assert [d["day"] for d in api.get("/api/oura/days").json()] == ["2027-01-01"]
