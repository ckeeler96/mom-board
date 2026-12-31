import pytest


def event(**changes):
    return {"title": "Dentist", "start": "2027-01-01T15:00", "end": "2027-01-01T16:00", "remind": 30} | changes


def showing(api):
    return [r["title"] for r in api.get("/api/reminders").json()]


@pytest.fixture
def at(clock, api):
    """at("14:30") sets the time on the board's clock, which starts five hours behind UTC."""
    def set_time(text, day="2027-01-01"):
        hour, minute = map(int, text.split(":"))
        assert hour < 19
        clock(f"{day}T{hour + 5:02}:{minute:02}")
    return set_time


def test_event_reminder_comes_on_time_and_leaves_when_over(api, at):
    api.post("/api/events", json=event())
    for time, expected in [("14:29", []), ("14:30", ["Dentist"]), ("15:59", ["Dentist"]), ("16:00", [])]:
        at(time)
        assert showing(api) == expected, time


def test_no_reminder_unless_asked(api, at):
    api.post("/api/events", json=event(remind=None))
    api.post("/api/todos", json={"title": "Call"})
    at("15:00")
    assert showing(api) == []
    assert api.post("/api/events", json=event(remind=999_999)).status_code == 422


def test_dismiss_and_snooze(api, at):
    api.post("/api/events", json=event())
    at("14:30")
    key = api.get("/api/reminders").json()[0]["key"]
    assert api.post("/api/reminders/snooze", json={"key": key, "minutes": 10}).status_code == 204
    assert showing(api) == []
    at("14:40")
    assert showing(api) == ["Dentist"]
    api.post("/api/reminders/snooze", json={"key": key, "minutes": 120})
    at("16:41")
    assert showing(api) == ["Dentist"]  # asked for, though the event is over
    api.post("/api/reminders/dismiss", json={"key": key})
    assert showing(api) == []


def test_moved_event_reminds_again(api, at):
    api.post("/api/events", json=event())
    at("14:30")
    api.post("/api/reminders/dismiss", json={"key": api.get("/api/reminders").json()[0]["key"]})
    api.post("/api/events/1/move", json={"start": "2027-01-01T17:00"})
    assert showing(api) == []
    at("16:30")
    assert showing(api) == ["Dentist"]


def test_repeating_events_remind_each_time(api, at):
    api.post("/api/events", json=event(recurrence={"freq": "daily"}))
    at("14:45")
    api.post("/api/reminders/dismiss", json={"key": api.get("/api/reminders").json()[0]["key"]})
    assert showing(api) == []
    at("14:45", "2027-01-02")
    assert showing(api) == ["Dentist"]
    # One date can lose or change its own reminder.
    api.put("/api/events/1/occurrences/2027-01-02T15:00:00", json=event(start="2027-01-02T15:00", end="2027-01-02T16:00", remind=None))
    assert showing(api) == []


def test_all_day_and_far_ahead(api, at):
    api.post("/api/events", json=event(title="Birthday", all_day=True, start="2027-01-02", end="2027-01-02", remind=-540))
    api.post("/api/events", json=event(title="Trip", all_day=True, start="2027-01-15", end="2027-01-16", remind=14 * 24 * 60))
    at("08:00")
    assert showing(api) == ["Trip"]
    at("08:59", "2027-01-02")
    assert showing(api) == ["Trip"]
    at("09:00", "2027-01-02")
    assert showing(api) == ["Trip", "Birthday"]
    at("00:00", "2027-01-03")
    assert showing(api) == ["Trip"]


def test_todo_reminder_until_done(api, at):
    todo = api.post("/api/todos", json={"title": "Call the vet", "remind_at": "2027-01-01T14:00"}).json()
    at("13:59")
    assert showing(api) == []
    at("14:00", "2027-01-03")
    assert showing(api) == ["Call the vet"]
    api.post(f"/api/todos/{todo['id']}/done", json={"done": True})
    assert showing(api) == []


def test_needs_the_password(anon):
    for path in ("reminders", "focus/2027-01-01", "care/2027-01-01"):
        assert anon.get(f"/api/{path}").status_code == 401


def test_follows_her_time_zone(api, clock):
    api.post("/api/events", json=event())
    clock("2027-01-01T20:30")  # 14:30 in Nashville, 15:30 in New York
    assert showing(api) == ["Dentist"]
    api.patch("/api/settings", json={"timezone": "America/Los_Angeles"})
    assert showing(api) == []
