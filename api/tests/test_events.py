import pytest


def event(**changes):
    return {"title": "Class", "start": "2027-01-04T09:00", "end": "2027-01-04T10:00"} | changes


def dates(api, first, last):
    found = api.get("/api/calendar", params={"from": first, "to": last})
    assert found.status_code == 200, found.text
    return [i["start"] for i in found.json()]


def test_crud(api):
    created = api.post("/api/events", json=event(color="#aabbcc")).json()
    assert api.get("/api/events/1").json() == created
    assert api.put("/api/events/1", json=event(title="New")).json()["title"] == "New"
    assert api.delete("/api/events/1").status_code == 200
    assert api.get("/api/events/1").status_code == 404
    assert dates(api, "2027-01-01", "2027-01-31") == []


@pytest.mark.parametrize("bad", [
    {"end": "2027-01-04T08:00"},
    {"title": "   "},
    {"start": "2027-01-04T09:00Z"},
    {"color": "red"},
    {"colour": "#aabbcc"},
    {"recurrence": {"freq": "daily", "weekdays": [0]}},
    {"recurrence": {"freq": "weekly", "weekdays": [2]}},
    {"recurrence": {"freq": "daily", "count": 2, "until": "2027-02-01"}},
    {"recurrence": {"freq": "daily", "until": "2027-01-01"}},
    {"recurrence": {"freq": "daily", "interval": 0}},
])
def test_rejects_bad_events(api, bad):
    assert api.post("/api/events", json=event(**bad)).status_code == 422


@pytest.mark.parametrize("recurrence,expected", [
    ({"freq": "daily", "count": 3}, ["04", "05", "06"]),
    ({"freq": "daily", "until": "2027-01-05"}, ["04", "05"]),
    ({"freq": "weekly"}, ["04", "11", "18", "25"]),
    ({"freq": "weekly", "weekdays": [0, 2], "until": "2027-01-13"}, ["04", "06", "11", "13"]),
    ({"freq": "weekly", "interval": 2}, ["04", "18"]),
    ({"freq": "monthly"}, ["04"]),
])
def test_recurrence(api, recurrence, expected):
    api.post("/api/events", json=event(recurrence=recurrence))
    assert dates(api, "2027-01-01", "2027-01-31") == [f"2027-01-{d}T09:00:00" for d in expected]


def test_yearly_far_ahead(api):
    api.post("/api/events", json=event(recurrence={"freq": "yearly"}))
    assert dates(api, "2035-01-01", "2035-12-31") == ["2035-01-04T09:00:00"]


def test_multi_day_event_shows_when_range_starts_midway(api):
    api.post("/api/events", json=event(all_day=True, start="2027-01-04T13:00", end="2027-01-08"))
    assert dates(api, "2027-01-08", "2027-01-09") == ["2027-01-04T00:00:00"]
    assert dates(api, "2027-01-09", "2027-01-09") == []


def test_change_and_cancel_one_occurrence(api):
    api.post("/api/events", json=event(recurrence={"freq": "weekly"}))
    url = "/api/events/1/occurrences/"
    assert api.delete(url + "2027-01-11T09:00:00").status_code == 200
    moved = {"title": "Moved", "start": "2027-02-20T15:00", "end": "2027-02-20T16:00"}
    assert api.put(url + "2027-01-18T09:00:00", json=moved).status_code == 204
    assert dates(api, "2027-01-01", "2027-01-31") == ["2027-01-04T09:00:00", "2027-01-25T09:00:00"]
    assert "2027-02-20T15:00:00" in dates(api, "2027-02-20", "2027-02-20")
    assert api.delete(url + "2027-01-12T09:00:00").status_code == 404

    same_pattern = event(title="Renamed", recurrence={"freq": "weekly"})
    api.put("/api/events/1", json=same_pattern)
    assert "2027-01-11T09:00:00" not in dates(api, "2027-01-01", "2027-01-31")
    api.put("/api/events/1", json=event(recurrence={"freq": "daily"}))
    assert len(dates(api, "2027-01-04", "2027-01-31")) == 28


def test_single_event_has_no_occurrences_to_change(api):
    api.post("/api/events", json=event())
    assert api.delete("/api/events/1/occurrences/2027-01-04T09:00:00").status_code == 422


@pytest.mark.parametrize("first,last", [("2027-02-01", "2027-01-01"), ("2020-01-01", "2027-01-01"),
                                        ("0001-01-01", "0001-01-02"), ("9999-12-30", "9999-12-31")])
def test_bad_ranges(api, first, last):
    assert api.get("/api/calendar", params={"from": first, "to": last}).status_code == 422


def test_feed_combines_everything_in_order(api):
    api.post("/api/events", json=event())
    api.post("/api/bible/plans/year", json={"start_date": "2027-01-04"})
    api.post("/api/travel/trips", json={"name": "Trip", "start_date": "2027-01-01", "end_date": "2027-01-05"})
    api.post("/api/travel/flights", json={
        "origin": "ORD", "destination": "SXM", "flight_number": "ua 0123",
        "departs_local": "2027-01-04T08:00", "arrives_local": "2027-01-04T15:00"})
    items = api.get("/api/calendar", params={"from": "2027-01-04", "to": "2027-01-04"}).json()
    assert [(i["type"], i["title"]) for i in items] == [
        ("trip", "Trip"), ("reading", "Genesis 1–3"), ("flight", "UA0123 ORD → SXM"), ("event", "Class")]


def test_moving_keeps_the_length_and_can_be_undone(api):
    api.post("/api/events", json=event(start="2027-01-04T22:30", end="2027-01-05T00:30"))
    result = api.post("/api/events/1/move", json={"start": "2027-01-31T23:15"}).json()
    assert result["label"] == "Moved “Class” to Sun, Jan 31, 11:15 PM"
    moved = api.get("/api/events/1").json()
    assert (moved["start"], moved["end"]) == ("2027-01-31T23:15:00", "2027-02-01T01:15:00")
    # A later change to something else survives the undo.
    api.put("/api/events/1", json=event(title="Renamed", start=moved["start"], end=moved["end"]))
    assert api.post(f"/api/undo/{result['undo']}").status_code == 204
    back = api.get("/api/events/1").json()
    assert (back["title"], back["start"], back["end"]) == ("Renamed", "2027-01-04T22:30:00", "2027-01-05T00:30:00")


def test_moving_an_all_day_event_ignores_the_time(api):
    api.post("/api/events", json=event(all_day=True, start="2027-01-04", end="2027-01-06"))
    assert api.post("/api/events/1/move", json={"start": "2027-01-10T15:00"}).json()["label"] == "Moved “Class” to Sun, Jan 10"
    moved = api.get("/api/events/1").json()
    assert (moved["start"], moved["end"]) == ("2027-01-10T00:00:00", "2027-01-12T00:00:00")


def test_moving_one_date_of_a_repeating_event(api):
    api.post("/api/events", json=event(recurrence={"freq": "weekly", "count": 3}))
    move = lambda start, occurrence="2027-01-11T09:00": api.post(
        "/api/events/1/move", json={"start": start, "occurrence": occurrence})
    first = move("2027-01-12T14:00").json()
    assert first["label"].endswith("just this once")
    expected = ["2027-01-04T09:00:00", "2027-01-12T14:00:00", "2027-01-18T09:00:00"]
    assert dates(api, "2027-01-01", "2027-01-31") == expected
    # Moved again, it is still the same date of the series, and undo goes back one step at a time.
    second = move("2027-01-13T08:00").json()
    assert dates(api, "2027-01-01", "2027-01-31")[1] == "2027-01-13T08:00:00"
    api.post(f"/api/undo/{second['undo']}")
    assert dates(api, "2027-01-01", "2027-01-31") == expected
    assert api.post("/api/events/1/move", json={"start": "2027-01-12T14:00"}).status_code == 422
    assert move("2027-01-12T14:00", "2027-01-12T09:00").status_code == 404
    api.delete("/api/events/1/occurrences/2027-01-18T09:00:00")
    assert move("2027-01-19T09:00", "2027-01-18T09:00").status_code == 404


def test_moving_keeps_what_was_changed_on_that_date(api):
    api.post("/api/events", json=event(recurrence={"freq": "daily", "count": 2}))
    api.put("/api/events/1/occurrences/2027-01-05T09:00:00",
            json=event(title="Special", start="2027-01-05T10:00", end="2027-01-05T13:00"))
    api.post("/api/events/1/move", json={"start": "2027-01-06T10:00", "occurrence": "2027-01-05T09:00"})
    item = api.get("/api/calendar", params={"from": "2027-01-06", "to": "2027-01-06"}).json()[0]
    assert (item["title"], item["start"], item["end"]) == ("Special", "2027-01-06T10:00:00", "2027-01-06T13:00:00")
