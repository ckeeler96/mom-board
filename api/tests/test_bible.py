from collections import Counter
from datetime import date, timedelta

import pytest

from app import bible, db
from app.bible_data import BOOKS, NEW_TESTAMENT, OLD_TESTAMENT, label
from app.bible_words import WORDS


def by_day(readings):
    """Words to read on each day."""
    days = Counter()
    for r in readings:
        days[r["day"]] += WORDS[r["book"]][r["chapter"] - 1]
    return days


def year(api, order="canonical", start="2027-01-01"):
    response = api.post("/api/bible/plans/year", json={"start_date": start, "reading_order": order})
    assert response.status_code == 201, response.text
    return api.get(f"/api/bible/plans/{response.json()['id']}").json()


def mark(api, plan, readings, **extra):
    return api.post(f"/api/bible/plans/{plan['id']}/mark",
                    json={"reading_ids": [r["id"] for r in readings], **extra})


def test_canon():
    assert (len(OLD_TESTAMENT), sum(OLD_TESTAMENT.values())) == (39, 929)
    assert (len(NEW_TESTAMENT), sum(NEW_TESTAMENT.values())) == (27, 260)


def test_label():
    assert label([("Genesis", 50), ("Exodus", 1), ("Exodus", 2)]) == "Genesis 50, Exodus 1–2"
    assert label([]) == ""


@pytest.mark.parametrize("order", ["canonical", "mixed"])
def test_year_plan_covers_every_chapter_once_in_365_days(api, order):
    plan = year(api, order)
    refs = [(r["book"], r["chapter"]) for r in plan["readings"]]
    assert len(set(refs)) == len(refs) == 1189
    assert plan["end_date"] == "2027-12-31"
    per_day = Counter(r["day"] for r in plan["readings"])
    assert set(per_day) == {(date(2027, 1, 1) + timedelta(days=n)).isoformat() for n in range(365)}
    assert 7 * 200 < min(by_day(plan["readings"]).values()) and max(by_day(plan["readings"]).values()) < 14 * 200
    assert plan["daily_minutes"]["typical"] in (10, 11)
    # Each testament stays in book order.
    order_of = {ref: i for i, ref in enumerate((b, c) for b, n in BOOKS.items() for c in range(1, n + 1))}
    for testament in (OLD_TESTAMENT, NEW_TESTAMENT):
        positions = [order_of[r] for r in refs if r[0] in testament]
        assert positions == sorted(positions)
    if order == "mixed":
        assert plan["today"]["label"] == "Genesis 1–2, Matthew 1"
        assert {r["day"] for r in plan["readings"] if r["book"] in OLD_TESTAMENT} == set(per_day)


def test_progress_streak_and_overdue(api, clock):
    plan = year(api)
    by_day = {}
    for r in plan["readings"]:
        by_day.setdefault(r["day"], []).append(r)
    mark(api, plan, by_day["2027-01-01"])
    clock("2027-01-02T18:00")
    assert mark(api, plan, by_day["2027-01-02"]).json()["current_streak"] == 2
    clock("2027-01-03T18:00")  # not read yet today: streak still alive, nothing overdue
    s = api.get("/api/bible/plans").json()[0]
    assert (s["current_streak"], s["days_overdue"]) == (2, 0)
    clock("2027-01-05T18:00")
    s = api.get("/api/bible/plans").json()[0]
    assert (s["current_streak"], s["longest_streak"], s["days_overdue"]) == (0, 2, 2)
    assert s["chapters_overdue"] == len(by_day["2027-01-03"]) + len(by_day["2027-01-04"])
    s = mark(api, plan, by_day["2027-01-03"] + by_day["2027-01-04"], read_on="2027-01-04").json()
    assert (s["current_streak"], s["days_overdue"]) == (1, 0)


def test_mark_rules(api, clock):
    plan = year(api)
    first = plan["readings"][:1]
    mark(api, plan, first)
    clock("2027-01-02T18:00")
    mark(api, plan, first)
    assert api.get("/api/bible/plans/1").json()["readings"][0]["read_on"] == "2027-01-01"
    assert mark(api, plan, first, read=False).json()["chapters_read"] == 0
    assert mark(api, plan, first, read_on="2027-01-03").status_code == 422
    other = year(api)
    assert mark(api, plan, other["readings"][:1]).status_code == 422


def test_reschedule(api, clock):
    plan = year(api, "mixed")
    mark(api, plan, plan["readings"][:4])
    clock("2027-06-01T18:00")
    s = api.post("/api/bible/plans/1/reschedule", json={}).json()
    assert (s["days_overdue"], s["end_date"], s["chapters_read"]) == (0, "2027-12-31", 4)
    unread = [r for r in api.get("/api/bible/plans/1").json()["readings"] if not r["read_on"]]
    assert len(unread) == 1185
    assert (unread[0]["day"], unread[-1]["day"]) == ("2027-06-01", "2027-12-31")
    assert len(by_day(unread)) == 214
    average = sum(by_day(unread).values()) / 214
    assert all(abs(n - average) < 1000 for n in by_day(unread).values())  # within five minutes
    assert {r["day"] for r in unread if r["book"] in OLD_TESTAMENT} == set(by_day(unread))  # still side by side
    assert len({r["day"] for r in unread if r["book"] in NEW_TESTAMENT}) > 150
    assert api.post("/api/bible/plans/1/reschedule", json={"end_date": "2027-05-31"}).status_code == 422


def test_book_study(api, clock):
    paced = api.post("/api/bible/plans/book",
                     json={"books": ["John", "Ruth"], "start_date": "2027-01-01", "chapters_per_day": 2}).json()
    assert (paced["name"], paced["chapters_total"], paced["end_date"]) == ("John, Ruth", 25, "2027-01-13")
    free = api.post("/api/bible/plans/book", json={"books": ["Jude"], "start_date": "2027-01-01"}).json()
    clock("2027-03-01T18:00")
    free = api.get(f"/api/bible/plans/{free['id']}").json()
    assert (free["days_overdue"], free["end_date"], free["next"]["book"]) == (0, None, "Jude")
    done = mark(api, free, free["readings"]).json()
    assert (done["finished"], done["percent"], done["next"]) == (True, 100.0, None)
    for books in ([], ["Hezekiah"], ["Jude", "Jude"]):
        bad = {"books": books, "start_date": "2027-01-01"}
        assert api.post("/api/bible/plans/book", json=bad).status_code == 422


def test_archive_hides_from_calendar_and_delete_keeps_notes(api):
    year(api)
    note = {"book": "Genesis", "chapter": 1, "body": "In the beginning"}
    assert api.post("/api/bible/notes", json=note).status_code == 201
    day = {"from": "2027-01-01", "to": "2027-01-01"}
    assert len(api.get("/api/calendar", params=day).json()) == 1
    api.patch("/api/bible/plans/1", json={"archived": True})
    assert api.get("/api/calendar", params=day).json() == []
    assert api.get("/api/bible/plans").json() == []
    assert len(api.get("/api/bible/plans", params={"archived": True}).json()) == 1
    assert api.delete("/api/bible/plans/1").status_code == 200
    assert len(api.get("/api/bible/notes").json()) == 1


def test_notes(api):
    api.post("/api/bible/notes", json={"book": "John", "body": "Whole book"})
    api.post("/api/bible/notes", json={"book": "John", "chapter": 3, "body": "Chapter"})
    assert len(api.get("/api/bible/notes", params={"book": "John"}).json()) == 2
    assert len(api.get("/api/bible/notes", params={"book": "John", "chapter": 3}).json()) == 1
    changed = api.put("/api/bible/notes/2", json={"book": "John", "chapter": 4, "body": "Edited"}).json()
    assert (changed["chapter"], changed["body"]) == (4, "Edited")
    assert api.delete("/api/bible/notes/2").status_code == 200
    for bad in ({"book": "Jude", "chapter": 2, "body": "x"}, {"book": "Jude", "body": ""}):
        assert api.post("/api/bible/notes", json=bad).status_code == 422


def test_custom_plan_and_choosing_what_comes_next(api, clock):
    body = {"start_date": "2027-01-01", "reading_order": "custom", "first_books": ["John", "Ruth"]}
    assert api.post("/api/bible/plans/year", json=body).json()["today"]["label"] == "John 1–3"
    before = api.get("/api/bible/plans/1").json()
    refs = {r["id"]: (r["book"], r["chapter"]) for r in before["readings"]}
    mark(api, before, before["readings"][:2])  # half of today's reading
    clock("2027-01-02T18:00")

    order = {"books": ["Romans", "John", "Ruth"]}
    s = api.put("/api/bible/plans/1/order", json=order).json()
    assert (s["next"]["book"], s["next"]["chapter"], s["next"]["day"]) == ("Romans", 1, "2027-01-01")
    after = api.get("/api/bible/plans/1").json()["readings"]
    assert [(r["id"], r["read_on"]) for r in after[:2]] == [(r["id"], "2027-01-01") for r in before["readings"][:2]]
    assert {r["id"]: (r["book"], r["chapter"]) for r in after} == refs  # ids still mean the same chapter
    assert {r["day"] for r in after} == {r["day"] for r in before["readings"]}  # same days, same finish
    assert [(r["book"], r["chapter"]) for r in after[17:20]] == [("Romans", 16), ("John", 3), ("John", 4)]
    assert max(by_day(after).values()) < 15 * 200


def books_left(api, plan_id=1):
    plan = api.get(f"/api/bible/plans/{plan_id}").json()
    return plan, list(dict.fromkeys(r["book"] for r in plan["readings"] if not r["read_on"]))


def test_picks_are_kept_through_any_number_of_changes(api):
    year(api, "custom")
    in_order = list(BOOKS)
    picks = []
    for book in reversed(in_order):  # all 66, one after another
        picks.append(book)
        assert api.put("/api/bible/plans/1/order", json={"books": picks}).status_code == 200
    plan, left = books_left(api)
    assert plan["picked"] == left == picks
    for n in range(40):
        picks.insert(0, picks.pop())
        api.put("/api/bible/plans/1/order", json={"books": picks})
    assert books_left(api)[1] == picks
    for some in (["Job", "Genesis"], []):
        api.put("/api/bible/plans/1/order", json={"books": some})
        plan, left = books_left(api)
        assert plan["picked"] == some and left == some + [b for b in in_order if b not in some]
    assert len(plan["readings"]) == 1189


def test_a_started_book_stays_in_the_list_and_a_finished_one_leaves_it(api):
    plan = year(api, "custom")
    mark(api, plan, [r for r in plan["readings"] if r["book"] == "Genesis"][:2])
    plan, _ = books_left(api)
    assert (plan["started"], plan["picked"]) == ("Genesis", ["Genesis"])
    api.put("/api/bible/plans/1/order", json={"books": ["Jude"]})  # left out, it still comes first
    assert books_left(api)[1][:3] == ["Genesis", "Jude", "Exodus"]
    api.put("/api/bible/plans/1/order", json={"books": ["Jude", "Genesis", "Ruth"]})  # or later, if she says so
    plan, left = books_left(api)
    assert left[:4] == ["Jude", "Genesis", "Ruth", "Exodus"] and plan["started"] is None
    mark(api, plan, [r for r in plan["readings"] if r["book"] == "Jude"])
    assert books_left(api)[0]["picked"] == ["Genesis", "Ruth"]
    assert api.put("/api/bible/plans/1/order", json={"books": ["Jude", "Ruth"]}).status_code == 200  # an older page still lists it
    assert books_left(api)[1][:3] == ["Genesis", "Ruth", "Exodus"]


def test_an_order_arranged_before_picks_were_kept(api):
    year(api, "custom")
    chosen = ["Nehemiah", "Job", "Numbers", "Deuteronomy", "Leviticus"]
    api.put("/api/bible/plans/1/order", json={"books": chosen})
    with db.tx() as conn:
        conn.execute("UPDATE bible_plans SET picked = NULL")
    plan, left = books_left(api)
    assert plan["picked"] == chosen and left[5:7] == ["Genesis", "Exodus"]
    with db.tx() as conn:
        conn.execute("DELETE FROM bible_plans")
    year(api)
    with db.tx() as conn:
        conn.execute("UPDATE bible_plans SET picked = NULL")
    assert api.get("/api/bible/plans").json()[0]["picked"] == []


def test_order_rules(api):
    year(api, "mixed")
    assert api.put("/api/bible/plans/1/order", json={"books": list(BOOKS)}).status_code == 422
    for bad in ({"reading_order": "canonical", "first_books": ["John"]},
                {"reading_order": "custom", "first_books": ["John", "John"]}):
        assert api.post("/api/bible/plans/year", json={"start_date": "2027-01-01"} | bad).status_code == 422
    api.post("/api/bible/plans/book", json={"books": ["Jude", "Titus"], "start_date": "2027-01-01"})
    assert api.put("/api/bible/plans/2/order", json={"books": ["Titus", "Ruth"]}).status_code == 422
    assert api.put("/api/bible/plans/2/order", json={"books": ["Titus", "Titus"]}).status_code == 422
    s = api.put("/api/bible/plans/2/order", json={"books": ["Titus", "Jude"]}).json()
    assert (s["next"]["book"], s["reading_order"]) == ("Titus", None)


def test_word_counts_match_the_books():
    assert {book: len(words) for book, words in WORDS.items()} == BOOKS
    assert 700_000 < sum(map(sum, WORDS.values())) < 800_000
    everything = [(n, book, i + 1) for book, words in WORDS.items() for i, n in enumerate(words)]
    assert (min(everything)[1:], max(everything)[1:]) == (("Psalms", 117), ("Psalms", 119))


@pytest.mark.parametrize("start, end, days", [
    ("2026-12-29", "2027-12-28", 365), ("2027-03-01", "2028-02-29", 366),
    ("2028-01-01", "2028-12-31", 366), ("2028-02-29", "2029-02-28", 366),
])
@pytest.mark.parametrize("order", ["canonical", "mixed", "custom"])
def test_a_year_is_a_year(api, start, end, days, order):
    plan = year(api, order, start)
    assert plan["end_date"] == end
    assert (len(by_day(plan["readings"])), max(by_day(plan["readings"]))) == (days, end)


@pytest.mark.parametrize("first", [[b] for b in BOOKS] + [list(BOOKS)[::-1], ["Psalms", "Luke", "Jude"]], ids=lambda b: b[0])
def test_any_starting_book_gives_even_days(first):
    _, readings = bible._year(bible.YearPlan(start_date="2027-01-01", reading_order="custom", first_books=first))
    words = by_day(readings)
    assert (len(readings), len(words), readings[0]["book"]) == (1189, 365, first[0])
    assert 6 * 200 < min(words.values()) and max(words.values()) < 15 * 200


def test_study_keeps_the_chosen_chapters_a_day(api):
    for pace in (1, 2, 3, 7, 50):
        body = {"books": ["Psalms", "John"], "start_date": "2027-01-01", "chapters_per_day": pace}
        plan = api.post("/api/bible/plans/book", json=body).json()
        counts = list(Counter(r["day"] for r in api.get(f"/api/bible/plans/{plan['id']}").json()["readings"]).values())
        assert set(counts[:-1]) == {pace} and counts[-1] <= pace
        s = api.put(f"/api/bible/plans/{plan['id']}/order", json={"books": ["John", "Psalms"]}).json()
        moved = Counter(r["day"] for r in api.get(f"/api/bible/plans/{plan['id']}").json()["readings"])
        assert (s["next"]["book"], list(moved.values())) == ("John", counts)


def test_preview_matches_the_plan_and_saves_nothing(api):
    for kind, body in (("year", {"reading_order": "mixed"}), ("year", {"reading_order": "custom", "first_books": ["John"]}),
                       ("book", {"books": ["Ruth"], "chapters_per_day": 1}), ("book", {"books": ["Ruth"]})):
        body |= {"start_date": "2027-01-01"}
        before = len(api.get("/api/bible/plans").json())
        preview = api.post(f"/api/bible/plans/{kind}/preview", json=body).json()
        assert len(api.get("/api/bible/plans").json()) == before
        plan = api.post(f"/api/bible/plans/{kind}", json=body).json()
        assert (preview["chapters"], preview["end_date"], preview["daily_minutes"]) == (
            plan["chapters_total"], plan["end_date"], plan["daily_minutes"])
    assert preview == {"chapters": 4, "end_date": None, "daily_minutes": None, "total_minutes": 12}


@pytest.mark.parametrize("order", ["canonical", "mixed"])
@pytest.mark.parametrize("end", ["2027-06-01", "2027-06-02", "2027-06-30", "2027-12-31", "2028-12-31", "2031-06-01"])
def test_catching_up_to_any_date(api, clock, order, end):
    plan = year(api, order)
    mark(api, plan, plan["readings"][:300])
    clock("2027-06-01T18:00")
    s = api.post("/api/bible/plans/1/reschedule", json={"end_date": end}).json()
    unread = [r for r in api.get("/api/bible/plans/1").json()["readings"] if not r["read_on"]]
    words = by_day(unread)
    assert (len(unread), s["days_overdue"], s["end_date"]) == (889, 0, end)
    assert max(words) == end and min(words) in ("2027-06-01", "2027-06-02")
    days = (date.fromisoformat(end) - date(2027, 6, 1)).days + 1
    if days < 400:
        assert max(words.values()) < sum(words.values()) / days + 1000
    for testament in (OLD_TESTAMENT, NEW_TESTAMENT):
        mine = [(list(BOOKS).index(r["book"]), r["chapter"]) for r in unread if r["book"] in testament]
        assert mine == sorted(mine)


def test_catching_up_counts_what_was_read_today(api, clock):
    plan = year(api)
    clock("2027-02-01T18:00")
    late = [r for r in plan["readings"] if r["day"] < "2027-02-01"]
    s = api.get("/api/bible/plans/1").json()
    assert s["catch_up_minutes"] == 11 and s["daily_minutes"]["typical"] == 10
    mark(api, plan, late[:8])  # well over a day's worth
    api.post("/api/bible/plans/1/reschedule", json={})
    unread = [r for r in api.get("/api/bible/plans/1").json()["readings"] if not r["read_on"]]
    assert min(by_day(unread)) == "2027-02-02"


def test_older_plans_are_evened_out_once(api, clock):
    plan = year(api, "canonical")
    refs = [(r["book"], r["chapter"]) for r in plan["readings"]]
    with db.tx() as conn:  # as it was made before: the same number of chapters every day
        conn.execute("UPDATE bible_plans SET balanced = 0")
        conn.executemany("UPDATE bible_readings SET day = ? WHERE id = ?",
                         [((date(2027, 1, 1) + timedelta(days=i * 365 // 1189)).isoformat(), r["id"]) for i, r in enumerate(plan["readings"])])
    old = api.get("/api/bible/plans/1").json()
    assert old["daily_minutes"]["high"] > 20
    mark(api, plan, plan["readings"][:2] + plan["readings"][500:503])
    kept = {r["id"]: (r["day"], r["read_on"]) for r in api.get("/api/bible/plans/1").json()["readings"] if r["read_on"]}
    bible.balance_older_plans()
    new = api.get("/api/bible/plans/1").json()
    assert {r["id"]: (r["day"], r["read_on"]) for r in new["readings"] if r["read_on"]} == kept and len(kept) == 5
    assert [(r["book"], r["chapter"]) for r in new["readings"]] == refs
    assert (new["end_date"], len(by_day(new["readings"]))) == ("2027-12-31", 365)
    assert new["daily_minutes"]["high"] <= 14 and new["daily_minutes"]["low"] >= 6
    api.patch("/api/bible/plans/1", json={"name": "Mine"})
    bible.balance_older_plans()  # nothing left to do
    assert api.get("/api/bible/plans/1").json()["readings"] == new["readings"]
