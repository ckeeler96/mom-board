import json
from urllib.parse import parse_qs, unquote, urlsplit

import httpx
import pytest

from app import db, google

KEYS = {"client_id": "ID", "client_secret": "SECRET"}
HERE = "https://someone.example/board/"
KEY = "0" * 31 + "a"


def timed(day, start="09:00", end="10:00", zone="-05:00", **more):
    return {"start": {"dateTime": f"{day}T{start}:00{zone}", "timeZone": "America/New_York"},
            "end": {"dateTime": f"{day}T{end}:00{zone}", "timeZone": "America/New_York"}, **more}


class FakeGoogle:
    """Plays Google's part, and remembers what it was sent."""

    def __init__(self):
        self.sent, self.changes, self.issued, self.access = [], [], 0, None
        self.offline = self.refuse_refresh = False
        self.scope, self.status = " ".join(google.SCOPES), None
        self.calendars = [
            {"id": "her@example.com", "summary": "her@example.com", "backgroundColor": "#9fe1e7", "accessRole": "owner", "primary": True, "selected": True},
            {"id": "family", "summary": "Family", "summaryOverride": "Us", "accessRole": "writer", "selected": True},
            {"id": "holidays", "summary": "Holidays", "accessRole": "reader"},
            {"id": "work", "summary": "Work", "accessRole": "freeBusyReader", "selected": True},
        ]
        self.events = {
            "her@example.com": {
                "one": timed("2027-01-05", summary="Dentist", description="Bring <b>card</b><br>Park &amp; ride", location="Main St"),
                "trip": {"summary": "Away", "start": {"date": "2027-01-08"}, "end": {"date": "2027-01-11"}},
                "club_1": timed("2027-01-06", "18:00", "19:00", summary="Club", recurringEventId="club"),
                "club_2": timed("2027-01-13", "18:00", "19:00", summary="Club", recurringEventId="club"),
                "party": timed("2027-01-07", summary="Party", attendees=[{"self": True}, {"email": "a@example.com"}]),
                "desk": timed("2027-01-07", summary="Home", eventType="workingLocation"),
                "bday": {"summary": "Birthday", "eventType": "birthday", "start": {"date": "2027-01-09"}, "end": {"date": "2027-01-10"}},
            },
            "family": {}, "holidays": {"new": {"summary": "Day off", "start": {"date": "2027-01-18"}, "end": {"date": "2027-01-19"}}},
        }
        self.masters = {"club": timed("2027-01-06", "18:00", "19:00", summary="Club", recurrence=["EXDATE;TZID=America/New_York:20270120T180000", "RRULE:FREQ=WEEKLY;BYDAY=WE"])}

    def __call__(self, method, url, params=None, data=None, json=None, headers=None, timeout=None):
        assert timeout
        self.sent.append((method, url))
        if self.offline:
            raise httpx.ConnectError("offline")
        if url == google.OAUTH + "token":
            if data["client_secret"] != "SECRET":
                return httpx.Response(401, json={"error": "invalid_client"})
            if self.refuse_refresh or data.get("code", "GOOD") != "GOOD":
                return httpx.Response(400, json={"error": "invalid_grant"})
            self.issued += 1
            self.access = f"access{self.issued}"
            return httpx.Response(200, json={"access_token": self.access, "expires_in": 3600, "scope": self.scope,
                                             **({"refresh_token": "lasting"} if "code" in data else {})})
        if url == google.OAUTH + "revoke":
            assert data == {"token": "lasting"}
            return httpx.Response(200)
        if headers["Authorization"] != f"Bearer {self.access}":
            return httpx.Response(401, json={})
        if self.status:
            return httpx.Response(self.status[0], json={"error": self.status[1]})
        path = url.removeprefix(google.DATA)
        if path == "users/me/calendarList":
            page = int(params.get("pageToken", 0))
            return httpx.Response(200, json={"items": self.calendars[page:page + 2], **({"nextPageToken": str(page + 2)} if page + 2 < len(self.calendars) else {})})
        _, calendar, _, *event = [unquote(p) for p in path.split("/")]
        events = self.events[calendar]
        if method == "GET" and not event:
            assert params["singleEvents"] == "true"
            return httpx.Response(200, json={"items": [{"id": k, **v} for k, v in events.items()]})
        if method == "POST":
            if json["id"] in events:
                return httpx.Response(409, json={"error": {}})
            self.changes.append((method, calendar, json))
            events[json["id"]] = {k: v for k, v in json.items() if k != "id"}
            return httpx.Response(200, json=json)
        where = self.masters if event[0] in self.masters else events
        if event[0] not in where:
            return httpx.Response(410, json={"error": {}})
        if method == "GET":
            return httpx.Response(200, json={"id": event[0], **where[event[0]]})
        self.changes.append((method, event[0], json))
        if method == "DELETE":
            del where[event[0]]
            for key in [k for k, e in events.items() if e.get("recurringEventId") == event[0]]:
                del events[key]
            return httpx.Response(204)
        where[event[0]] = {**where[event[0]], **json}
        for k in ("start", "end"):
            where[event[0]][k] = {n: v + ("-05:00" if n == "dateTime" and len(v) == 19 else "") for n, v in where[event[0]][k].items() if v}
        return httpx.Response(200, json={"id": event[0], **where[event[0]]})


@pytest.fixture
def fake(api, monkeypatch):
    fake = FakeGoogle()
    monkeypatch.setattr(google.httpx, "request", fake)
    return fake


def sign_in(api):
    url = api.post("/api/google/connect", json={"redirect": HERE, "app": KEYS}).json()["url"]
    asked = {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}
    return asked, api.post("/api/google/finish", json={"code": "GOOD", "state": asked["state"]})


@pytest.fixture
def on(api, fake):
    assert sign_in(api)[1].json()["connected"]
    assert api.post("/api/google/check", json={}).json() == {"changed": True}
    fake.changes.clear()
    return fake


def feed(api, first="2027-01-01", last="2027-01-31"):
    return {i["title"]: i for i in api.get(f"/api/calendar?from={first}&to={last}").json() if i.get("google")}


def body(item, **changes):
    return {k: item[k] for k in ("title", "notes", "location", "all_day", "start", "end")} | changes


def test_off_until_connected(api, fake):
    assert api.get("/api/google").json()["connected"] is False
    assert api.post("/api/google/check", json={"now": True}).json() == {"changed": False}
    assert api.post("/api/google/connect", json={"redirect": HERE}).status_code == 422
    assert fake.sent == []


def test_sign_in(api, fake):
    asked, reply = sign_in(api)
    assert asked["redirect_uri"] == HERE and asked["access_type"] == "offline" and asked["code_challenge_method"] == "S256"
    assert reply.json()["connected"] and "SECRET" not in reply.text
    # Each sign-in works once.
    assert api.post("/api/google/finish", json={"code": "GOOD", "state": asked["state"]}).status_code == 422


def test_sign_in_problems(api, fake):
    fake.scope = google.SCOPES[0]
    assert "tick every box" in sign_in(api)[1].json()["detail"]
    fake.scope = " ".join(google.SCOPES)
    url = api.post("/api/google/connect", json={"redirect": HERE}).json()["url"]
    state = parse_qs(urlsplit(url).query)["state"][0]
    assert "didn't accept" in api.post("/api/google/finish", json={"code": "BAD", "state": state}).json()["detail"]
    assert api.post("/api/google/finish", json={"code": "GOOD", "state": "x"}).status_code == 422
    assert api.post("/api/google/connect", json={"redirect": "http://elsewhere.example/", "app": KEYS}).status_code == 422
    url = api.post("/api/google/connect", json={"redirect": HERE, "app": {**KEYS, "client_secret": "NO"}}).json()["url"]
    state = parse_qs(urlsplit(url).query)["state"][0]
    assert "Client ID" in api.post("/api/google/finish", json={"code": "GOOD", "state": state}).json()["detail"]


def test_events_come_in(api, on):
    found = feed(api)
    assert set(found) == {"Dentist", "Away", "Club", "Party", "Birthday"}
    d = found["Dentist"]
    assert (d["start"], d["end"], d["notes"], d["color"]) == ("2027-01-05T09:00:00", "2027-01-05T10:00:00", "Bring card\nPark & ride", "#9fe1e7")
    assert d["id"] < 0 and d["google"]["read_only"] is None and not d["repeats"]
    assert found["Club"]["repeats"]
    assert (found["Away"]["start"], found["Away"]["end"]) == ("2027-01-08T00:00:00", "2027-01-10T00:00:00")
    assert "invited" in found["Party"]["google"]["read_only"] and found["Birthday"]["google"]["read_only"]
    assert set(feed(api, "2027-01-10", "2027-01-10")) == {"Away"}
    calendars = api.get("/api/google").json()["calendars"]
    assert [(c["name"], c["editable"], c["shown"]) for c in calendars] == [
        ("My calendar", True, True), ("Us", True, True), ("Holidays", False, False)]


def test_times_follow_the_board(api, on):
    api.patch("/api/settings", json={"timezone": "America/Los_Angeles"})
    assert feed(api)["Dentist"]["start"] == "2027-01-05T06:00:00"
    assert feed(api)["Away"]["start"] == "2027-01-08T00:00:00"


def test_checks_are_spaced_out_and_keep_ids(api, on, clock):
    before = feed(api)["Dentist"]["id"]
    on.events["her@example.com"]["one"]["summary"] = "Doctor"
    assert api.post("/api/google/check", json={}).json() == {"changed": False}
    clock("2027-01-01T18:06")
    assert api.post("/api/google/check", json={}).json() == {"changed": True}
    assert feed(api)["Doctor"]["id"] == before
    del on.events["her@example.com"]["one"]
    assert api.post("/api/google/check", json={"now": True}).json() == {"changed": True}
    assert "Doctor" not in feed(api)
    assert api.post("/api/google/check", json={"now": True}).json() == {"changed": False}


def test_a_calendar_can_be_shown_or_not(api, on):
    assert api.put("/api/google/calendars", json={"id": "holidays", "shown": True}).status_code == 200
    assert "only be looked at" in feed(api)["Day off"]["google"]["read_only"]
    api.put("/api/google/calendars", json={"id": "her@example.com", "shown": False})
    api.post("/api/google/check", json={"now": True})
    assert set(feed(api)) == {"Day off"}


def test_offline_and_signed_out_keep_the_events(api, on):
    on.offline = True
    api.post("/api/google/check", json={"now": True})
    state = api.get("/api/google").json()
    assert "Couldn't reach Google" in state["problem"] and state["connected"] and feed(api)
    assert api.delete(f"/api/google/events/{-feed(api)['Dentist']['id']}").status_code == 502
    assert "Dentist" in feed(api)
    on.offline, on.refuse_refresh, on.access = False, True, "other"
    api.post("/api/google/check", json={"now": True})
    state = api.get("/api/google").json()
    assert not state["connected"] and "Sign in again" in state["problem"] and feed(api)


def test_access_is_renewed(api, on):
    on.access = "other"
    api.post("/api/google/check", json={"now": True})
    assert api.get("/api/google").json()["problem"] is None and on.issued == 2


def test_calendar_api_switched_off(api, fake):
    sign_in(api)
    fake.status = (403, {"errors": [{"reason": "accessNotConfigured"}]})
    api.post("/api/google/check", json={"now": True})
    assert "switched off" in api.get("/api/google").json()["problem"]


def test_only_what_changed_is_sent(api, on):
    item = feed(api)["Dentist"]
    path = f"/api/google/events/{item['google']['id']}"
    assert api.put(path, json=body(item)).status_code == 200 and on.changes == []
    assert api.put(path, json=body(item, title="Dr. Lee")).status_code == 200
    assert on.changes == [("PATCH", "one", {"summary": "Dr. Lee"})]
    assert feed(api)["Dr. Lee"]["start"] == "2027-01-05T09:00:00"
    api.put(path, json=body(feed(api)["Dr. Lee"], all_day=True, end="2027-01-06T00:00:00"))
    assert on.changes[-1][2]["end"] == {"date": "2027-01-07", "dateTime": None, "timeZone": None}
    found = feed(api)["Dr. Lee"]
    assert found["all_day"] and found["end"] == "2027-01-06T00:00:00"


def test_move(api, on):
    item = feed(api)["Dentist"]
    assert api.post(f"/api/google/events/{item['google']['id']}/move", json={"start": "2027-01-12T15:30:00"}).status_code == 200
    assert (feed(api)["Dentist"]["start"], feed(api)["Dentist"]["end"]) == ("2027-01-12T15:30:00", "2027-01-12T16:30:00")
    away = feed(api)["Away"]
    api.post(f"/api/google/events/{away['google']['id']}/move", json={"start": "2027-01-20T00:00:00"})
    assert on.changes[-1][2]["end"]["date"] == "2027-01-23"


def test_one_date_or_every_date(api, on):
    item = feed(api, last="2027-01-10")["Club"]
    path = f"/api/google/events/{item['google']['id']}"
    api.put(path, json=body(item, title="Club early"))
    assert on.changes == [("PATCH", "club_1", {"summary": "Club early"})]
    whole = api.get(path + "/series").json()
    assert whole["recurrence"] == {"freq": "weekly", "interval": 1, "weekdays": [2], "until": None, "count": None} and not whole["own_pattern"]
    api.put(path, json=body(whole, series=True, recurrence=whole["recurrence"], location="Hall"))
    assert on.changes[-1] == ("PATCH", "club", {"location": "Hall"})
    api.put(path, json=body(whole, series=True, location="Hall", recurrence={**whole["recurrence"], "weekdays": [2, 4], "until": "2027-03-01"}))
    sent = on.changes[-1][2]
    assert sent["recurrence"] == ["EXDATE;TZID=America/New_York:20270120T180000", "RRULE:FREQ=WEEKLY;BYDAY=WE,FR;UNTIL=20270302T045959Z"]
    assert sent["start"]["timeZone"] == "America/New_York"
    assert api.delete(path + "?which=series").status_code == 200
    assert "Club" not in feed(api) and "Club early" not in feed(api)


def test_a_pattern_of_its_own_is_left_alone(api, on):
    on.masters["club"]["recurrence"] = ["RRULE:FREQ=MONTHLY;BYDAY=1WE"]
    path = f"/api/google/events/{feed(api)['Club']['google']['id']}"
    whole = api.get(path + "/series").json()
    assert whole["own_pattern"] and whole["recurrence"] is None
    api.put(path, json=body(whole, series=True, title="Guild"))
    assert on.changes == [("PATCH", "club", {"summary": "Guild"})]
    assert api.put(path, json=body(whole, series=True, start="2027-01-07T18:00:00", end="2027-01-07T19:00:00")).status_code == 422


def test_delete(api, on):
    item = feed(api)["Dentist"]
    path = f"/api/google/events/{item['google']['id']}"
    assert api.delete(path).status_code == 200 and on.changes == [("DELETE", "one", None)]
    assert "Dentist" not in feed(api)
    assert api.delete(path).status_code == 200  # already gone is fine
    assert api.put(path, json=body(item, title="x")).status_code == 404


def test_not_from_here(api, on):
    for title in ("Party", "Birthday"):
        item = feed(api)[title]
        path = f"/api/google/events/{item['google']['id']}"
        assert api.put(path, json=body(item, title="x")).status_code == 422
        assert api.delete(path).status_code == 422
        assert api.post(path + "/move", json={"start": "2027-01-20T00:00:00"}).status_code == 422
    assert on.changes == []


def test_add(api, on):
    new = {"calendar": "family", "key": KEY, "title": "Picnic", "start": "2027-01-15T12:00:00", "end": "2027-01-15T13:00:00",
           "recurrence": {"freq": "monthly", "count": 3}}
    assert api.post("/api/google/events", json=new).status_code == 201
    assert api.post("/api/google/events", json=new).status_code == 201  # sent again after a lost answer
    assert len(on.changes) == 1
    sent = on.changes[0][2]
    assert sent["recurrence"] == ["RRULE:FREQ=MONTHLY;COUNT=3"]
    assert sent["start"] == {"dateTime": "2027-01-15T12:00:00", "timeZone": "America/New_York"}
    assert api.post("/api/google/events", json={**new, "calendar": "holidays"}).status_code == 422


def test_the_boards_own_events_stay_here(api, on):
    on.sent.clear()
    api.post("/api/events", json={"title": "Private", "start": "2027-01-15T12:00:00", "end": "2027-01-15T13:00:00"})
    assert on.sent == [] and on.changes == []


def test_disconnect(api, on):
    assert api.post("/api/google/disconnect", json={}).json() == {"cancelled_at_google": True}
    state = api.get("/api/google").json()
    assert state["app_saved"] and not state["connected"] and not state["calendars"] and not feed(api)
    api.post("/api/google/disconnect", json={"forget_app": True})
    assert not api.get("/api/google").json()["app_saved"]


def test_backups_leave_it_out(api, on, tmp_path):
    copy = tmp_path / "copy.db"
    copy.write_bytes(api.get("/api/backup").content)
    data = copy.read_bytes()
    for private in (b"SECRET", b"lasting", b"access1", b"Dentist", b"her@example.com"):
        assert private not in data
    conn = db.connect(copy)
    assert conn.execute("SELECT count(*) FROM google_events").fetchone()[0] == 0
    conn.close()


@pytest.mark.parametrize("line, wanted", [
    ("RRULE:FREQ=DAILY;INTERVAL=2;COUNT=5", {"freq": "daily", "interval": 2, "count": 5}),
    ("RRULE:FREQ=WEEKLY;WKST=SU;UNTIL=20270201T045959Z;BYDAY=TU,TH", {"freq": "weekly", "weekdays": [1, 3], "until": "2027-01-31"}),
    ("RRULE:FREQ=YEARLY;UNTIL=20300105", {"freq": "yearly", "until": "2030-01-05"}),
    ("RRULE:FREQ=MONTHLY;BYMONTHDAY=5", {"freq": "monthly"}),
    ("RRULE:FREQ=MONTHLY;BYMONTHDAY=-1", None), ("RRULE:FREQ=MONTHLY;BYDAY=2TU", None),
    ("RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=TU,SU", None), ("RRULE:FREQ=HOURLY", None),
])
def test_reading_repeats(line, wanted):
    from datetime import datetime
    from zoneinfo import ZoneInfo
    rule = google._read_rule([line], datetime(2027, 1, 5, 9), ZoneInfo("America/New_York"))
    empty = {"interval": 1, "weekdays": [], "until": None, "count": None}
    assert (json.loads(rule.model_dump_json()) if rule else None) == (wanted and {**empty, **wanted})
