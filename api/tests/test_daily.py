import pytest

TODAY = "2027-01-01"  # a Friday


def day(api, when=TODAY):
    response = api.get(f"/api/daily/{when}")
    assert response.status_code == 200, response.text
    return response.json()


def log(api, when, done=True, habit=1):
    return api.put(f"/api/habits/{habit}/days/{when}", json={"taken": int(done)}).status_code


def test_empty_day(api):
    d = day(api)
    assert (d["water"], d["water_goal"], d["mood"], d["energy"], d["note"], d["habits"]) == (0, 8, None, None, "", [])
    assert [r["day"] for r in d["recent"]][::6] == ["2026-12-26", TODAY]


def test_changing_one_thing_keeps_the_rest(api):
    url = f"/api/daily/{TODAY}"
    api.patch(url, json={"water": 3})
    api.patch(url, json={"mood": 4, "energy": 2})
    d = api.patch(url, json={"note": "A good day"}).json()
    assert (d["water"], d["mood"], d["energy"], d["note"]) == (3, 4, 2, "A good day")
    assert api.patch(url, json={"mood": None}).json()["mood"] is None
    assert day(api)["recent"][-1] == {"day": TODAY, "water": 3, "mood": None, "energy": 2}
    for bad in ({"water": -1}, {"mood": 6}, {"energy": 0}, {"sleep": 8}):
        assert api.patch(url, json=bad).status_code == 422
    assert api.patch("/api/daily/2027-01-02", json={"water": 1}).status_code == 422
    assert api.patch("/api/daily/2026-12-25", json={"note": "Christmas"}).status_code == 200


def test_water_goal(api):
    assert api.put("/api/water-goal", json={"glasses": 10}).status_code == 204
    assert day(api)["water_goal"] == 10
    assert api.put("/api/water-goal", json={"glasses": 0}).status_code == 422


def test_daily_streak(api, clock):
    api.post("/api/habits", json={"name": "Walk"})
    for d in ("2026-12-28", "2026-12-30", "2026-12-31"):
        assert log(api, d) == 204
    h = day(api)["habits"][0]
    assert (h["streak"], h["that_day"]["done"]) == (2, False)  # today isn't over, so the streak holds
    log(api, TODAY)
    log(api, TODAY)
    assert day(api)["habits"][0]["streak"] == 3
    assert [w["done"] for w in day(api)["habits"][0]["week"]] == [False, False, True, False, True, True, True]
    log(api, TODAY, done=False)
    clock("2027-01-03T18:00")
    assert day(api, "2027-01-03")["habits"][0]["streak"] == 0
    assert log(api, "2027-01-04") == 422
    assert log(api, TODAY, habit=9) == 404


def test_streak_skips_days_off(api):
    api.post("/api/habits", json={"name": "Gym", "weekdays": [0, 2, 4]})
    for d in ("2026-12-25", "2026-12-28", "2026-12-30"):
        log(api, d)
    h = day(api)["habits"][0]
    assert (h["streak"], h["that_day"]["scheduled"]) == (3, True)
    assert day(api, "2026-12-31")["habits"][0]["that_day"]["scheduled"] is False


def test_habit_editing(api):
    api.post("/api/habits", json={"name": "Vitamin D", "kind": "vitamin", "weekdays": [6, 5, 4, 3, 2, 1, 0]})
    assert day(api)["habits"][0]["weekdays"] == []
    log(api, TODAY)
    renamed = api.put("/api/habits/1", json={"name": "D3", "kind": "vitamin", "weekdays": [4, 0]}).json()
    assert (renamed["name"], renamed["weekdays"]) == ("D3", [0, 4])
    assert day(api)["habits"][0]["that_day"]["done"] is True
    for bad in ({"name": ""}, {"name": "x", "weekdays": [7]}, {"name": "x", "kind": "other"}):
        assert api.post("/api/habits", json=bad).status_code == 422
    assert api.delete("/api/habits/1").status_code == 200
    assert day(api)["habits"] == []


def test_todos(api, clock):
    for t in ({"title": "Someday"}, {"title": "Later", "due": "2027-01-09"}, {"title": "Dentist", "due": TODAY}):
        assert api.post("/api/todos", json=t).status_code == 201
    titles = lambda: [t["title"] for t in api.get("/api/todos").json()]
    assert titles() == ["Dentist", "Later", "Someday"]
    assert api.post("/api/todos/3/done", json={"done": True}).json()["done_on"] == TODAY
    assert titles() == ["Later", "Someday", "Dentist"]
    feed = api.get("/api/calendar", params={"from": TODAY, "to": "2027-01-31"}).json()
    assert [(i["type"], i["title"], i["done"]) for i in feed] == [("todo", "Dentist", True), ("todo", "Later", False)]
    clock("2027-02-15T18:00")
    assert titles() == ["Later", "Someday"]  # finished long ago
    assert api.post("/api/todos/3/done", json={"done": False}).json()["done_on"] is None
    assert api.put("/api/todos/2", json={"title": "Moved", "due": None}).json()["due"] is None
    assert api.delete("/api/todos/2").status_code == 200
    assert api.post("/api/todos", json={"title": " "}).status_code == 422


def test_doses(api, clock):
    vitamin = {"name": "Vitamin C", "kind": "vitamin", "dose": " 500 mg ", "times": 2}
    assert api.post("/api/habits", json=vitamin).json()["dose"] == "500 mg"
    assert day(api)["habits"][0]["that_day"]["taken"] == 0  # adding it doesn't check it off
    api.put(f"/api/habits/1/days/{TODAY}", json={"taken": 1})

    def seen(when=TODAY):
        d = day(api, when)["habits"][0]["that_day"]
        return d["taken"], d["times"], d["dose"], d["done"]

    assert seen() == (1, 2, "500 mg", False)
    assert day(api)["habits"][0]["streak"] == 0
    url = f"/api/habits/1/days/{TODAY}"
    api.put(url, json={"taken": 2})
    assert seen() == (2, 2, "500 mg", True)
    assert day(api)["habits"][0]["streak"] == 1

    # A change today counts for today; a change tomorrow leaves today as it was.
    api.put("/api/habits/1", json={**vitamin, "dose": "1000 mg"})
    assert seen() == (2, 2, "1000 mg", True)
    clock("2027-01-02T18:00")
    api.put("/api/habits/1", json={**vitamin, "dose": "250 mg", "times": 3})
    assert seen() == (2, 2, "1000 mg", True)
    assert seen("2027-01-02") == (0, 3, "250 mg", False)
    api.put(url, json={"taken": 1})  # correcting a past day keeps its own dose
    assert seen() == (1, 2, "1000 mg", False)
    assert [w["taken"] for w in day(api, "2027-01-02")["habits"][0]["week"]][-2:] == [1, 0]
    api.put(url, json={"taken": 0})
    assert seen()[0] == 0
    for bad in ({"taken": -1}, {"taken": 7}, {}):
        assert api.put(url, json=bad).status_code == 422
    for bad in ({"times": 0}, {"times": 7}, {"dose": "x" * 61}):
        assert api.put("/api/habits/1", json={**vitamin, **bad}).status_code == 422
