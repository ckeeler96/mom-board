import base64

import pytest

TODAY = "2027-01-01"  # a Friday
JPEG = base64.b64encode(b"\xff\xd8\xff" + b"picture").decode()


def undo(api, response):
    assert api.post(f"/api/undo/{response.json()['undo']}").status_code == 204


# ---------- To-dos on the planner, and projects ----------


def test_moving_a_todo_takes_its_reminder_along(api):
    api.post("/api/todos", json={"title": "Call", "due": TODAY, "remind_at": f"{TODAY}T17:00"})
    moved = api.post("/api/todos/1/move", json={"due": "2027-01-04"})
    assert moved.json()["label"] == "Moved “Call” to Mon, Jan 4"
    todo = api.get("/api/todos").json()[0]
    assert (todo["due"], todo["remind_at"]) == ("2027-01-04", "2027-01-04T17:00:00")
    undo(api, moved)
    todo = api.get("/api/todos").json()[0]
    assert (todo["due"], todo["remind_at"]) == (TODAY, f"{TODAY}T17:00:00")
    api.post("/api/todos/1/move", json={"due": None})
    todo = api.get("/api/todos").json()[0]
    assert (todo["due"], todo["remind_at"]) == (None, f"{TODAY}T17:00:00")
    assert api.post("/api/todos/1/move", json={}).status_code == 422


def test_projects_hold_ordinary_todos(api):
    api.post("/api/projects", json={"name": "Garden", "due": "2027-04-01"})
    api.post("/api/projects", json={"name": "Attic", "status": "paused"})
    for title in ("Seeds", "Soil"):
        assert api.post("/api/todos", json={"title": title, "project_id": 1}).status_code == 201
    api.post("/api/todos/1/done", json={"done": True})
    garden, attic = api.get("/api/projects").json()
    assert (garden["done"], garden["total"], [t["title"] for t in garden["todos"]]) == (1, 2, ["Soil", "Seeds"])
    assert attic["total"] == 0
    assert api.post("/api/todos", json={"title": "X", "project_id": 9}).status_code == 404
    gone = api.delete("/api/projects/1")
    assert [t["project_id"] for t in api.get("/api/todos").json()] == [None, None]
    undo(api, gone)
    assert api.get("/api/projects").json()[0]["total"] == 2


# ---------- Goals ----------


def test_goal_progress_by_number_and_by_steps(api):
    api.post("/api/goals", json={"title": "Run", "area": "health", "target": 500, "unit": "miles"})
    assert api.post("/api/goals/1/progress", json={"current": 125}).json()["share"] == 0.25
    assert api.post("/api/goals/1/progress", json={"current": 900}).json()["share"] == 1
    goal = api.post("/api/goals", json={"title": "Paint the room"}).json()
    assert goal["share"] is None
    for title in ("Pick a color", "Paint"):
        api.post("/api/goals/2/steps", json={"title": title})
    assert api.post("/api/goal-steps/1/done", json={"done": True}).json()["share"] == 0.5
    done = api.post("/api/goals/2/done", json={"done": True}).json()
    assert (done["share"], done["done_on"]) == (1, TODAY)
    assert [g["id"] for g in api.get("/api/goals").json()] == [1, 2]
    for bad in ({"target": 0}, {"area": "money"}, {"title": " "}):
        assert api.post("/api/goals", json={"title": "X"} | bad).status_code == 422


def test_goal_photo(api):
    api.post("/api/goals", json={"title": "See Greece"})
    assert api.get("/api/goals").json()[0]["photo"] is None
    assert api.get("/api/goals/1/photo").status_code == 404
    for version in (1, 2):
        assert api.put("/api/goals/1/photo", json={"image": JPEG}).status_code == 204
        assert api.get("/api/goals").json()[0]["photo"] == version
    picture = api.get("/api/goals/1/photo")
    assert (picture.headers["content-type"], picture.content[:3]) == ("image/jpeg", b"\xff\xd8\xff")
    gone = api.delete("/api/goals/1")
    undo(api, gone)
    assert api.get("/api/goals/1/photo").status_code == 200
    for bad in ("not base64!", base64.b64encode(b"<svg onload=x>").decode(), base64.b64encode(b"\xff\xd8\xff" + b"0" * 3_000_001).decode()):
        assert api.put("/api/goals/1/photo", json={"image": bad}).status_code == 422


# ---------- Vision boards ----------


def test_vision_board(api):
    api.post("/api/boards", json={"name": "2027"})
    assert api.post("/api/boards/1/pins", json={"text": " "}).status_code == 422
    api.post("/api/boards/1/pins", json={"image": JPEG})
    api.post("/api/boards/1/pins", json={"text": "Be still"})
    board = api.post("/api/boards/1/pins", json={"text": "Beach", "image": JPEG}).json()
    assert [(p["text"], p["has_image"]) for p in board["pins"]] == [("", True), ("Be still", False), ("Beach", True)]
    assert api.get("/api/pins/1/image").status_code == 200 and api.get("/api/pins/2/image").status_code == 404
    assert api.put("/api/boards/1/order", json={"ids": [3, 1, 2]}).status_code == 204
    pins = lambda: [p["id"] for p in api.get("/api/boards").json()[0]["pins"]]
    assert pins() == [3, 1, 2]
    assert api.put("/api/boards/1/order", json={"ids": [3, 1]}).status_code == 409
    assert api.put("/api/pins/2", json={"text": ""}).status_code == 422
    assert api.put("/api/pins/1", json={"text": ""}).status_code == 204
    undo(api, api.delete("/api/pins/1"))
    assert pins() == [3, 1, 2]
    undo(api, api.delete("/api/boards/1"))
    assert pins() == [3, 1, 2] and api.get("/api/pins/3/image").status_code == 200


# ---------- Challenges ----------


@pytest.fixture
def challenge(api):
    return api.post("/api/challenges", json={"name": "Reading", "start": "2026-12-28", "days": 5, "tasks": ["Read", "Walk"]}).json()


def tick(api, day, *tasks, done=True):
    return [api.put(f"/api/challenge-tasks/{t}/days/{day}", json={"done": done}).status_code for t in tasks]


def current(api):
    return api.get("/api/challenges").json()[0]


def test_a_day_counts_once_everything_is_ticked(api, challenge):
    assert (challenge["done"], challenge["streak"], challenge["missed"]) == (0, 0, ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"])
    tick(api, "2026-12-31", 1, 2)
    tick(api, TODAY, 1)
    c = current(api)
    assert (c["done"], c["streak"]) == (1, 1)  # today is still going
    tick(api, TODAY, 2)
    assert current(api)["streak"] == 2
    tick(api, "2026-12-31", 2, done=False)
    c = current(api)
    assert (c["streak"], c["missed"][-1], c["log"][3]["ticked"]) == (1, "2026-12-31", [1])


def test_finishing_and_the_edges(api, challenge, clock):
    assert tick(api, "2027-01-02", 1) == [422]
    assert tick(api, "2026-12-27", 1) == [422]
    for day in ("2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", TODAY):
        assert tick(api, day, 1, 2) == [204, 204]
    c = current(api)
    assert c["finished"] and not c["over"] and c["streak"] == 5
    clock("2027-01-05T18:00")
    c = current(api)
    assert c["finished"] and c["over"]
    assert tick(api, "2027-01-03", 1) == [422]


def test_starting_over_can_be_undone(api, challenge):
    tick(api, "2026-12-28", 1, 2)
    again = api.patch("/api/challenges/1", json={"start": TODAY})
    assert again.json()["label"] == "“Reading” starts over"
    assert (current(api)["done"], current(api)["start"]) == (0, TODAY)
    undo(api, again)
    assert (current(api)["done"], current(api)["start"]) == (1, "2026-12-28")
    assert "undo" not in api.patch("/api/challenges/1", json={"name": "Books"}).json()
    undo(api, api.delete("/api/challenges/1"))
    assert current(api)["done"] == 1
    for bad in ({"tasks": []}, {"days": 1}):
        assert api.post("/api/challenges", json={"name": "X", "start": TODAY, "days": 5, "tasks": ["A"]} | bad).status_code == 422


# ---------- The recap ----------


def test_recap_of_an_empty_year(api):
    r = api.get("/api/recap/2027").json()
    assert r["so_far"] and r["events"] == r["todos"] == r["books"]["count"] == r["chapters"]["count"] == 0
    assert r["travel"] == {"trips": [], "flights": 0, "miles_flown": 0, "miles_driven": 0, "countries": []}
    assert api.get("/api/recap/2030").json()["events"] == 0


def test_recap_counts_the_right_year_and_nothing_still_to_come(api, clock):
    clock("2027-06-30T18:00")
    for title, day, rating in (("Emma", "2027-02-01", 5), ("Old", "2026-12-31", 5), ("Meh", "2027-03-01", 2)):
        api.post("/api/books", json={"title": title, "status": "finished", "finished_on": day, "rating": rating})
    api.put("/api/books/goals/2027", json={"books": 12})
    api.post("/api/events", json={"title": "Class", "start": "2027-06-28T09:00", "end": "2027-06-28T10:00",
                                  "recurrence": {"freq": "daily", "count": 10}})
    api.post("/api/habits", json={"name": "Read"})
    api.post("/api/habits", json={"name": "Vitamin D", "kind": "vitamin", "times": 2})
    for day in ("2027-06-01", "2027-06-02", "2026-06-01"):
        api.put(f"/api/habits/1/days/{day}", json={"taken": 1})
    api.put("/api/habits/2/days/2027-06-01", json={"taken": 2})
    api.patch("/api/daily/2027-06-01", json={"water": 33, "mood": 5, "note": "Lovely"})
    api.post("/api/focus", json={"key": "abcdefgh", "day": "2027-05-01", "minutes": 25})
    for departs in ("2027-03-01", "2027-11-01"):
        api.post("/api/travel/flights", json={"origin": "JFK", "destination": "LHR", "departs_local": f"{departs}T19:00",
                                              "arrives_local": f"{departs[:-1]}2T07:00"})
    r = api.get("/api/recap/2027").json()
    assert (r["books"]["count"], r["books"]["goal"], [b["title"] for b in r["books"]["favorites"]]) == (2, 12, ["Emma"])
    assert r["events"] == 3
    assert r["habits"] == {"done": 2, "best": {"name": "Read", "days": 2}}
    assert (r["water"], r["great_days"], r["notes"], r["focus_minutes"]) == ({"glasses": 33, "gallons": 2}, 1, 1, 25)
    assert (r["travel"]["flights"], r["travel"]["countries"]) == (1, ["GB", "US"]) and 3400 < r["travel"]["miles_flown"] < 3500
    assert api.get("/api/recap/2026").json()["books"]["count"] == 1
