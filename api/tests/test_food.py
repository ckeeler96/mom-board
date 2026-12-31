from fractions import Fraction

import pytest

from app import db
from app.food import combine, guess_section, scale

WEEK = {"first": "2027-01-01", "last": "2027-01-07"}
TACOS = {"name": "Tacos", "ingredients": [
    {"name": "Ground beef", "quantity": "1 lb"}, {"name": "Tortillas"}, {"name": "Onion", "quantity": "1/2"}]}


def on_list(api, unchecked=True):
    items = api.get("/api/groceries").json()["items"]
    return {i["name"]: i["quantity"] for i in items if not (unchecked and i["checked_at"])}


@pytest.mark.parametrize("a,b,total", [
    ("1 lb", "2 lbs", "3 lbs"), ("2", "3", "5"), ("1/2 cup", "1 1/2 cup", "2 cup"), ("1/3", "1/3", "2/3"),
    ("0.5 lb", "0.25 lb", "3/4 lb"), ("1.1", "1.1", "2.2"), ("", "2", "2"), ("2", "", "2"), ("", "", ""),
    ("1 lb", "2 cups", "1 lb + 2 cups"), ("2-3", "2-3", "2-3 + 2-3"), ("a bunch", "1", "a bunch + 1"),
    ("1/0", "1", "1/0 + 1"),
])
def test_combine(a, b, total):
    assert combine(a, b) == total


@pytest.mark.parametrize("quantity,times,result", [
    ("1 lb", 2, "2 lb"), ("1 1/2 cups", 2, "3 cups"), ("3", Fraction(1, 2), "1 1/2"), ("a pinch", 4, "a pinch"),
    ("", 3, ""), ("0.5 lb", 1, "0.5 lb"),
])
def test_scale(quantity, times, result):
    assert scale(quantity, Fraction(times)) == result


@pytest.mark.parametrize("name,section", [
    ("Tomatoes", "Produce"), ("Strawberries", "Produce"), ("Green beans", "Produce"), ("Chicken broth", "Pantry"),
    ("Apple juice", "Drinks"), ("Peanut butter", "Pantry"), ("Frozen peas", "Frozen"), ("Ice cream", "Frozen"),
    ("canned tomatoes", "Pantry"), ("Chicken thighs", "Meat & seafood"), ("Eggs", "Dairy & eggs"),
    ("Paper towels", "Household"), ("Hummus", "Other"), ("123", "Other"),
])
def test_guess_section(name, section):
    assert guess_section(name) == section


def test_list_adds_up_checks_off_and_clears(api):
    first = api.post("/api/groceries/items", json={"name": "Milk", "quantity": "1"}).json()
    again = api.post("/api/groceries/items", json={"name": "milk", "quantity": "1"}).json()
    assert (again["id"], again["quantity"], again["section"]) == (first["id"], "2", "Dairy & eggs")
    url = f"/api/groceries/items/{first['id']}/check"
    assert api.post(url, json={"checked": True}).json()["checked_at"]
    api.post("/api/groceries/items", json={"name": "Milk"})  # bought already, so this is a new one
    assert len(api.get("/api/groceries").json()["items"]) == 2
    assert api.post("/api/groceries/clear-checked").status_code == 200
    assert on_list(api) == {"Milk": ""}
    assert api.post("/api/groceries/items", json={"name": " "}).status_code == 422
    assert api.post("/api/groceries/items", json={"name": "Milk", "section": "Moon"}).status_code == 422


def test_remembers_section_and_store(api):
    store = api.post("/api/stores", json={"name": "Costco"}).json()["id"]
    assert api.post("/api/stores", json={"name": "costco"}).status_code == 409
    item = api.post("/api/groceries/items", json={"name": "Hummus"}).json()
    assert (item["section"], item["store_id"]) == ("Other", None)
    api.put(f"/api/groceries/items/{item['id']}", json={"name": "Hummus", "section": "Produce", "store_id": store})
    api.delete(f"/api/groceries/items/{item['id']}")
    item = api.post("/api/groceries/items", json={"name": "hummus"}).json()
    assert (item["section"], item["store_id"]) == ("Produce", store)
    other = api.post("/api/groceries/items", json={"name": "Hummus", "store_id": None}).json()
    assert other["id"] != item["id"]  # asked for somewhere else, so listed separately
    assert api.post("/api/groceries/items", json={"name": "Hummus", "store_id": 99}).status_code == 404

    assert api.put(f"/api/stores/{store}", json={"name": "COSTCO"}).json()["name"] == "COSTCO"
    assert api.delete(f"/api/stores/{store}").status_code == 200
    assert {i["store_id"] for i in api.get("/api/groceries").json()["items"]} == {None}


def test_week_to_grocery_list_once(api, clock):
    meal = api.post("/api/meals", json=TACOS).json()["id"]
    for day in ("2027-01-01", "2027-01-03", "2027-01-05"):
        api.post("/api/meal-plan", json={"day": day, "slot": "dinner", "meal_id": meal})
    api.post("/api/meal-plan", json={"day": "2027-01-04", "slot": "lunch", "title": "Leftovers"})
    clock("2027-01-02T18:00")  # January 1 is over, so its ingredients aren't needed
    assert api.post("/api/meal-plan/shop", json=WEEK).json() == {"meals": 2}
    assert on_list(api) == {"Ground beef": "2 lb", "Tortillas": "", "Onion": "1"}
    assert api.post("/api/meal-plan/shop", json=WEEK).json() == {"meals": 0}
    assert on_list(api)["Ground beef"] == "2 lb"
    plan = api.get("/api/meal-plan", params={"from": "2027-01-01", "to": "2027-01-07"}).json()
    assert [(p["title"], p["shopped"], p["to_shop"]) for p in plan] == [
        ("Tacos", False, True), ("Tacos", True, False), ("Leftovers", False, False), ("Tacos", True, False)]
    assert api.post("/api/meal-plan/shop", json={"first": "2027-01-07", "last": "2027-01-01"}).status_code == 422


def test_changing_a_planned_meal(api):
    tacos = api.post("/api/meals", json=TACOS).json()["id"]
    soup = api.post("/api/meals", json={"name": "Soup", "ingredients": [{"name": "Broth"}]}).json()["id"]
    entry = {"day": "2027-01-02", "slot": "dinner", "meal_id": tacos}
    api.post("/api/meal-plan", json=entry)
    api.post("/api/meal-plan/shop", json=WEEK)
    moved = api.put("/api/meal-plan/1", json=entry | {"day": "2027-01-03"}).json()
    assert (moved["day"], moved["shopped"]) == ("2027-01-03", True)
    assert api.put("/api/meal-plan/1", json=entry | {"meal_id": soup}).json()["to_shop"] is True
    for bad in ({"meal_id": None}, {"title": "Both"}, {"slot": "brunch"}):
        assert api.put("/api/meal-plan/1", json=entry | bad).status_code == 422
    assert api.delete("/api/meal-plan/1").status_code == 200


def test_meal_rename_and_delete_follow_into_the_plan(api):
    api.post("/api/meals", json=TACOS)
    assert api.post("/api/meals", json={"name": "tacos"}).status_code == 409
    api.post("/api/meal-plan", json={"day": "2027-01-02", "slot": "dinner", "meal_id": 1})
    renamed = api.put("/api/meals/1", json=TACOS | {"name": "Fish tacos", "ingredients": [{"name": "Cod"}]}).json()
    assert [i["name"] for i in renamed["ingredients"]] == ["Cod"]
    week = {"from": "2027-01-01", "to": "2027-01-07"}
    assert api.get("/api/meal-plan", params=week).json()[0]["title"] == "Fish tacos"
    api.delete("/api/meals/1")
    [entry] = api.get("/api/meal-plan", params=week).json()
    assert (entry["title"], entry["meal_id"], entry["to_shop"]) == ("Fish tacos", None, False)


def test_board_from_before_meals_keeps_its_data(env, monkeypatch):
    every = db.MIGRATIONS
    monkeypatch.setattr(db, "MIGRATIONS", every[:1])
    db.migrate()
    with db.tx() as conn:
        db.insert(conn, "trips", {"name": "Keep", "notes": "", "start_date": "2027-02-01", "end_date": "2027-02-02"})
    monkeypatch.setattr(db, "MIGRATIONS", every)
    db.migrate()
    with db.tx(write=False) as conn:
        assert conn.execute("SELECT name FROM trips").fetchone()["name"] == "Keep"
        assert conn.execute("SELECT count(*) FROM meals").fetchone()[0] == 0


def test_cooking_for_others_and_eating_out(api):
    api.post("/api/meals", json=TACOS | {"serves": 2, "steps": "Brown the beef.\nFill the tortillas."})
    assert api.get("/api/meals").json()[0]["steps"].startswith("Brown")
    dinner = {"day": "2027-01-02", "slot": "dinner"}
    assert api.post("/api/meal-plan", json=dinner | {"meal_id": 1}).json()["people"] == 2
    party = api.put("/api/meal-plan/1", json=dinner | {"meal_id": 1, "people": 6, "guests": "Sam's family"}).json()
    assert (party["people"], party["guests"]) == (6, "Sam's family")
    out = api.post("/api/meal-plan", json=dinner | {"title": "Thai place", "eating_out": True}).json()
    assert (out["eating_out"], out["to_shop"], out["people"]) == (True, False, 1)
    assert api.post("/api/meal-plan", json=dinner | {"meal_id": 1, "eating_out": True}).status_code == 422
    assert api.post("/api/meal-plan", json=dinner | {"meal_id": 1, "people": 0}).status_code == 422
    assert api.post("/api/meal-plan/shop", json=WEEK).json() == {"meals": 1}
    assert on_list(api) == {"Ground beef": "3 lb", "Tortillas": "", "Onion": "1 1/2"}
