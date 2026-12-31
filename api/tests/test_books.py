import time

import httpx
import pytest

from app import library


def test_add_rate_and_note(api):
    book = api.post("/api/books", json={"title": " Persuasion ", "author": "Jane Austen"}).json()
    assert (book["title"], book["status"], book["finished_on"], book["rating"]) == ("Persuasion", "reading", None, None)
    done = api.put(f"/api/books/{book['id']}", json={"title": "Persuasion", "author": "Jane Austen", "status": "finished", "rating": 5,
                                                     "notes": "The letter!"}).json()
    assert (done["finished_on"], done["rating"], done["notes"]) == ("2027-01-01", 5, "The letter!")
    again = api.put(f"/api/books/{book['id']}", json={"title": "Persuasion", "status": "reading", "finished_on": "2026-05-01"}).json()
    assert again["finished_on"] is None  # reading it again: no longer counted as finished


def test_finished_today_where_she_is(api, clock):
    clock("2027-01-01T03:00")  # still New Year's Eve in the east
    assert api.post("/api/books", json={"title": "A", "status": "finished"}).json()["finished_on"] == "2026-12-31"
    assert api.post("/api/books", json={"title": "B", "status": "finished", "finished_on": "2027-01-01"}).status_code == 422


@pytest.mark.parametrize("bad", [{"title": "  "}, {"rating": 0}, {"rating": 6}, {"rating": 4.5}, {"status": "lost"}, {"pages": 3}])
def test_refuses(api, bad):
    assert api.post("/api/books", json={"title": "A"} | bad).status_code == 422


def test_order_and_goals(api):
    for title, day in (("Old", "2026-03-01"), ("New", "2026-12-30")):
        api.post("/api/books", json={"title": title, "status": "finished", "finished_on": day})
    api.post("/api/books", json={"title": "Later", "status": "want"})
    assert api.put("/api/books/goals/2027", json={"books": 12}).status_code == 204
    api.put("/api/books/goals/2027", json={"books": 24})
    api.put("/api/books/goals/2026", json={"books": 5})
    api.put("/api/books/goals/2026", json={"books": None})
    found = api.get("/api/books").json()
    assert [b["title"] for b in found["books"]] == ["New", "Old", "Later"]
    assert found["goals"] == {"2027": 24}
    for bad in ({"books": 0}, {}):
        assert api.put("/api/books/goals/2027", json=bad).status_code == 422
    assert api.put("/api/books/goals/3000", json={"books": 1}).status_code == 422


def test_delete_can_be_undone(api):
    book = api.post("/api/books", json={"title": "Emma", "rating": 4, "notes": "Matchmaking"}).json()
    gone = api.delete(f"/api/books/{book['id']}").json()
    assert gone["label"] == "Deleted “Emma”" and api.get("/api/books").json()["books"] == []
    api.post(f"/api/undo/{gone['undo']}")
    assert api.get("/api/books").json()["books"] == [book]
    assert api.delete("/api/books/99").status_code == 404


def test_needs_login(anon):
    assert anon.get("/api/books").status_code == 401


# ---------- Looking books up ----------

JPEG = b"\xff\xd8 a cover"


def doc(title, author, n, cover=None, editions=5):
    return {"key": f"/works/OL{n}W", "title": title, "author_name": [author, "A Translator"], "cover_i": cover,
            "first_publish_year": 1900 + n, "edition_count": editions}


@pytest.fixture
def web(api, monkeypatch):
    """A stand-in for Open Library. state["error"] makes every request fail."""
    state = {"docs": [], "error": None, "calls": [], "cover": JPEG}

    def get(url, params=None, **kwargs):
        state["calls"].append((url, params))
        if state["error"]:
            raise state["error"]
        request = httpx.Request("GET", url)
        if "covers." in url:
            return httpx.Response(200 if state["cover"] else 404, content=state["cover"] or b"", request=request)
        return httpx.Response(200, json={"docs": state["docs"]}, request=request)
    monkeypatch.setattr(library.httpx, "get", get)
    monkeypatch.setenv("BOOK_LOOKUP", "true")
    return state


OFFLINE = httpx.ConnectError("[Errno -3] Temporary failure in name resolution")


def settle(api):
    for _ in range(300):
        body = api.get("/api/books").json()
        if not body["lookup"]["checking"]:
            return body
        time.sleep(0.01)
    raise AssertionError("still checking")


def test_choose_from_matches(api, web):
    web["docs"] = [doc("Emma", "Jane Austen", 1), doc("Emma", "Jane Austen", 2, 77), doc("Emma", "Alexander McCall Smith", 3), {**doc("X", "Y", 4), "key": "../x"}]
    found = api.get("/api/books/lookup", params={"title": 'Emma: "a novel"', "author": "Austen"}).json()
    assert [(b["title"], b["author"], b["cover_id"]) for b in found] == [("Emma", "Jane Austen", 77), ("Emma", "Alexander McCall Smith", None)]
    assert web["calls"][0][1]["q"] == "Emma a novel Austen"
    assert api.get("/api/books/covers/77").content == JPEG
    book = api.post("/api/books", json={"title": "Emma", "author": "Jane Austen", "work_key": "/works/OL2W", "cover_id": 77}).json()
    body = settle(api)
    assert body["books"][0]["has_cover"] is True and body["lookup"]["waiting"] == 0
    image = api.get(f"/api/books/{book['id']}/cover")
    assert (image.content, image.headers["content-type"]) == (JPEG, "image/jpeg")
    assert len([c for c in web["calls"] if "covers." in c[0]]) == 1  # the one already seen is reused


def test_no_internet_then_back(api, web):
    web["error"] = OFFLINE
    answer = api.get("/api/books/lookup", params={"title": "Persuasion"})
    assert (answer.status_code, answer.json()["detail"]) == (503, "There's no internet connection right now.")
    api.post("/api/books", json={"title": "persuasion", "notes": "Mine"})
    library._state.update(problem=None)
    settle(api)
    look = settle(api)["lookup"]
    assert (look["waiting"], look["problem"]) == (1, "offline")
    tries = len(web["calls"])
    settle(api)
    assert len(web["calls"]) == tries  # waits a little between tries
    web.update(error=None, docs=[doc("Persuasion", "Jane Austen", 1, 5)])
    library._state["tried"] -= 21
    settle(api)
    body = settle(api)
    [book] = body["books"]
    assert (book["title"], book["author"], book["notes"], book["has_cover"]) == ("persuasion", "Jane Austen", "Mine", True)
    assert body["lookup"]["waiting"] == 0 and body["lookup"]["problem"] is None


@pytest.mark.parametrize("author,docs,want", [
    ("", [("Emma", "Jane Austen"), ("Emma", "Alexander McCall Smith")], None),  # which one? Hers to say
    ("McCall Smith", [("Emma", "Jane Austen"), ("Emma", "Alexander McCall Smith")], "Alexander McCall Smith"),
    ("", [("Emma's Wedding", "Betty Neels")], None),
    ("Somebody Else", [("Emma", "Jane Austen")], None),
    ("", [("The Emma!", "Jane Austen"), ("Emma Kate", "P. Polacco")], "Jane Austen"),
    ("", [], None),
])
def test_only_fills_in_what_is_certain(api, web, author, docs, want):
    web["docs"] = [doc(t, a, n + 1, n + 10) for n, (t, a) in enumerate(docs)]
    api.post("/api/books", json={"title": "Emma", "author": author})
    settle(api)
    [book] = settle(api)["books"]
    assert (book["title"], book["lookup"], book["has_cover"]) == ("Emma", "done" if want else "unsure", bool(want))
    assert book["author"] == (author or want or "")


def test_changing_a_book_keeps_or_drops_its_cover(api, web):
    book = api.post("/api/books", json={"title": "Emma", "work_key": "/works/OL2W", "cover_id": 77}).json()
    settle(api)
    path = f"/api/books/{book['id']}"
    assert api.put(path, json={"title": "Emma (mine)", "rating": 4}).json()["has_cover"] is True
    gone = api.delete(path).json()
    api.post(f"/api/undo/{gone['undo']}")
    assert api.get(path + "/cover").content == JPEG  # comes back with its book
    bare = api.put(path, json={"title": "Emma", "work_key": None, "cover_id": None}).json()
    assert (bare["has_cover"], bare["lookup"]) == (False, "done")
    settle(api)
    assert settle(api)["books"][0]["cover_id"] is None  # not put back against her wish


def test_missing_cover_and_a_new_spelling(api, web):
    web["cover"] = None
    book = api.post("/api/books", json={"title": "Emma", "work_key": "/works/OL2W", "cover_id": 77}).json()
    settle(api)
    body = settle(api)
    assert (body["books"][0]["cover_id"], body["lookup"]["waiting"]) == (None, 0)
    typed = api.post("/api/books", json={"title": "Persuason"}).json()
    settle(api)
    assert settle(api)["books"][0]["lookup"] == "unsure"
    assert api.put(f"/api/books/{typed['id']}", json={"title": "Persuason", "rating": 5}).json()["lookup"] == "unsure"
    assert api.put(f"/api/books/{typed['id']}", json={"title": "Persuasion"}).json()["lookup"] == "wanted"
    assert book["id"] != typed["id"]


def test_trouble_at_open_library(api, web):
    web["error"] = httpx.ReadTimeout("slow")
    answer = api.get("/api/books/lookup", params={"title": "Emma"})
    assert (answer.status_code, answer.json()["detail"]) == (503, "Open Library isn't answering right now.")
    web.update(error=None, docs=[{"title": None}])
    assert api.get("/api/books/lookup", params={"title": "Emma"}).status_code == 503
    assert api.get("/api/books/lookup", params={"title": "  "}).status_code == 422


def test_bad_values_and_turned_off(api, web, monkeypatch):
    for bad in ({"work_key": "/etc/passwd"}, {"work_key": "/works/OL1W/../x"}, {"cover_id": -1}):
        assert api.post("/api/books", json={"title": "A"} | bad).status_code == 422
    monkeypatch.setenv("BOOK_LOOKUP", "false")
    api.post("/api/books", json={"title": "Emma"})
    assert settle(api)["lookup"] == {"enabled": False, "waiting": 0, "checking": False, "problem": None}
    assert api.get("/api/books/lookup", params={"title": "Emma"}).status_code == 503 and web["calls"] == []
