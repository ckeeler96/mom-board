TODAY = "2027-01-01"  # a Friday


def test_focus_counts_each_session_once(api):
    body = {"key": "abcdefgh1", "day": TODAY, "minutes": 25, "title": " Taxes "}
    for _ in range(2):
        assert api.post("/api/focus", json=body).status_code == 204
    api.post("/api/focus", json=body | {"key": "abcdefgh2", "minutes": 10, "title": ""})
    found = api.get(f"/api/focus/{TODAY}").json()
    assert (found["minutes"], [s["title"] for s in found["sessions"]]) == (35, ["Taxes", ""])
    gone = api.delete("/api/focus/1").json()
    assert api.get(f"/api/focus/{TODAY}").json()["minutes"] == 10
    assert api.post(f"/api/undo/{gone['undo']}").status_code == 204
    assert api.get(f"/api/focus/{TODAY}").json()["minutes"] == 35
    assert api.post("/api/focus", json=body | {"key": "abcdefgh3", "day": "2027-01-02"}).status_code == 422
    assert api.post("/api/focus", json=body | {"key": "abcdefgh3", "minutes": 0}).status_code == 422


def care(api, day=TODAY):
    return api.get(f"/api/care/{day}").json()


def names(api, day=TODAY):
    return [s["name"] for s in care(api, day)["steps"] if s["scheduled"]]


def step(api, name, **more):
    return api.post("/api/care/steps", json={"name": name, **more}).json()


def test_routine_by_weekday(api):
    step(api, "Cleanser")
    step(api, "Wash hair", area="hair", weekdays=[0, 4])
    step(api, "Mask", part="evening", weekdays=[6])
    assert names(api) == ["Cleanser", "Wash hair"]
    assert names(api, "2027-01-03") == ["Cleanser", "Mask"]
    week = care(api)["week"]
    assert (week[0]["day"], week[-1]["day"]) == ("2026-12-27", "2027-01-02")
    assert [d["special"] for d in week] == [["Mask"], ["Wash hair"], [], [], [], ["Wash hair"], []]
    assert step(api, "All", weekdays=[0, 1, 2, 3, 4, 5, 6])["weekdays"] == []


def test_checking_off(api):
    step(api, "Cleanser")
    url = "/api/care/steps/1/days/"
    for _ in range(2):
        assert api.put(url + TODAY, json={"done": True}).status_code == 204
    assert care(api)["steps"][0]["done"] and care(api)["week"][5]["done"] == 1
    assert not care(api, "2026-12-31")["steps"][0]["done"]
    api.put(url + TODAY, json={"done": False})
    assert not care(api)["steps"][0]["done"]
    assert api.put(url + "2027-01-02", json={"done": True}).status_code == 422
    assert api.put("/api/care/steps/9/days/" + TODAY, json={"done": True}).status_code == 404


def test_order_leaves_other_steps_alone(api):
    for name in "ABCD":
        step(api, name)
    assert api.put("/api/care/steps/order", json={"step_ids": [4, 1]}).status_code == 204
    assert names(api) == ["D", "B", "C", "A"]
    for bad in ([1, 1], [9], []):
        assert api.put("/api/care/steps/order", json={"step_ids": bad}).status_code == 422


def test_products(api):
    product = api.post("/api/care/products", json={"name": "Gentle wash", "opened_on": TODAY}).json()
    step(api, "Cleanser", product_id=product["id"])
    assert api.post("/api/care/steps", json={"name": "X", "product_id": 99}).status_code == 404
    gone = api.delete("/api/care/products/1").json()
    assert care(api)["steps"][0]["product_id"] is None
    api.post(f"/api/undo/{gone['undo']}")
    assert (care(api)["steps"][0]["product_id"], care(api)["products"][0]["name"]) == (1, "Gentle wash")
    assert api.put("/api/care/products/1", json={"name": "Gentle wash", "status": "finished"}).json()["status"] == "finished"


def test_deleting_a_step_can_be_undone_with_its_history(api):
    step(api, "Cleanser")
    api.put("/api/care/steps/1/days/" + TODAY, json={"done": True})
    gone = api.delete("/api/care/steps/1").json()
    assert care(api)["steps"] == []
    api.post(f"/api/undo/{gone['undo']}")
    assert care(api)["steps"][0]["done"]
