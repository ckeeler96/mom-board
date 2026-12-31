import httpx
import pytest

from app import airlines, live
from app.geo import along, distance_km

TRIP = {"name": "Beach", "start_date": "2027-01-28", "end_date": "2027-02-04"}
# Chicago 08:00 (14:00 UTC) to St. Maarten 15:00 (19:00 UTC): five hours.
FLIGHT = {"flight_number": "UA 1234", "origin": "ord", "destination": "SXM",
          "departs_local": "2027-01-28T08:00", "arrives_local": "2027-01-28T15:00"}
ORD, SXM = (41.97694, -87.90815), (18.041, -63.1089)
MIDDLE = along(ORD, SXM, 0.5)


def plane(**changes):
    return {"flight": "UAL1234 ", "lat": MIDDLE[0], "lon": MIDDLE[1], "alt_baro": 35000,
            "gs": 450.2, "track": 130.1, "t": "B738", "r": "N1", "seen_pos": 1.0} | changes


@pytest.fixture
def feed(monkeypatch):
    """feed(plane, ...) makes the live service answer with those aircraft; returns the list of calls."""
    calls = []

    def answer(*aircraft, status=200, body=None):
        def get(url, **kwargs):
            calls.append(url)
            content = {"json": {"ac": list(aircraft)}} if body is None else {"text": body}
            return httpx.Response(status, request=httpx.Request("GET", url), **content)
        monkeypatch.setattr(live.httpx, "get", get)
        live._cache.clear()
        return calls
    return answer


def test_geo():
    assert distance_km((40.6399, -73.7787), (51.4706, -0.461941)) == pytest.approx(5540, abs=15)  # JFK-LHR
    assert along(ORD, SXM, 0) == pytest.approx(ORD)
    assert along(ORD, SXM, 1) == pytest.approx(SXM)
    assert distance_km(ORD, MIDDLE) == pytest.approx(distance_km(ORD, SXM) / 2)


def test_callsigns():
    assert airlines.callsign("UA0123") == "UAL123"
    assert airlines.callsign("B6100") == "JBU100"
    assert airlines.callsign("ZZ1") is None


def test_airport_search(api):
    def codes(q):
        return [a["code"] for a in api.get("/api/travel/airports", params={"q": q}).json()]
    assert codes("ord")[0] == "ORD"
    assert set(codes("chicago")) >= {"ORD", "MDW"}
    assert len(codes("international")) == 10
    assert codes("zzzzzz") == []


def test_trip_status_follows_dates(api, clock):
    trip = api.post("/api/travel/trips", json=TRIP).json()
    assert (trip["status"], trip["days_until"]) == ("upcoming", 27)
    for now, status in [("2027-01-28T12:00", "current"), ("2027-02-05T03:00", "current"),
                        ("2027-02-05T12:00", "past")]:
        clock(now)
        assert api.get("/api/travel/trips/1").json()["status"] == status
    assert api.post("/api/travel/trips", json=TRIP | {"end_date": "2027-01-01"}).status_code == 422


def test_flight_times_use_airport_zones(api):
    f = api.post("/api/travel/flights", json=FLIGHT).json()
    assert (f["departs_utc"], f["arrives_utc"]) == ("2027-01-28T14:00:00+00:00", "2027-01-28T19:00:00+00:00")
    assert (f["duration_minutes"], f["callsign"], f["origin"]["code"]) == (300, "UAL1234", "ORD")
    # Eastward over the date line: lands "before" it leaves, and shows on the calendar.
    back = {"origin": "SYD", "destination": "LAX", "departs_local": "2027-03-10T10:00",
            "arrives_local": "2027-03-10T05:30"}
    f = api.post("/api/travel/flights", json=back).json()
    assert f["duration_minutes"] == 14 * 60 + 30
    day = {"from": "2027-03-10", "to": "2027-03-10"}
    assert len(api.get("/api/calendar", params=day).json()) == 1


@pytest.mark.parametrize("bad", [
    {"origin": "XXX"}, {"origin": "SXM"}, {"arrives_local": "2027-01-28T09:00"},
    {"arrives_local": "2027-02-28T15:00"}, {"flight_number": "hello"}, {"callsign": "12"},
])
def test_rejects_bad_flights(api, bad):
    assert api.post("/api/travel/flights", json=FLIGHT | bad).status_code == 422


def test_missing_trip(api):
    assert api.post("/api/travel/flights", json=FLIGHT | {"trip_id": 9}).status_code == 404


def test_places_and_map(api, clock):
    api.post("/api/travel/trips", json=TRIP)
    api.post("/api/travel/flights", json=FLIGHT | {"trip_id": 1})
    spot = {"name": "Philipsburg", "country": "sx", "lat": 18.03, "lon": -63.05}
    assert api.post("/api/travel/places", json=spot | {"trip_id": 1}).json()["status"] == "planned"
    api.post("/api/travel/places", json=spot | {"name": "Paris", "country": "FR", "status": "been"})
    assert api.post("/api/travel/places", json=spot).status_code == 422
    assert api.post("/api/travel/places", json=spot | {"trip_id": 1, "status": "been"}).status_code == 422

    m = api.get("/api/travel/map").json()
    assert m["countries"] == {"SX": "planned", "FR": "been", "US": "planned"}
    assert m["next_trip"]["name"] == "Beach"
    assert m["totals"] == {"flights_taken": 0, "km_flown": 0, "miles_driven": 0, "countries_been": 1}
    clock("2027-03-01T00:00")
    m = api.get("/api/travel/map").json()
    assert m["next_trip"] is None
    assert m["totals"]["flights_taken"] == 1 and m["totals"]["countries_been"] == 3
    assert m["totals"]["km_flown"] == m["routes"][0]["distance_km"]

    trip = api.get("/api/travel/trips/1").json()
    assert (len(trip["flights"]), len(trip["places"])) == (1, 1)
    api.delete("/api/travel/trips/1")
    assert api.get("/api/travel/flights").json() == []
    assert [p["name"] for p in api.get("/api/travel/places").json()] == ["Paris"]


def test_marking_countries_and_states_on_the_map(api):
    mark = lambda code, status: api.put(f"/api/travel/visited/{code}", json={"status": status}).status_code
    get = lambda: api.get("/api/travel/map").json()
    api.post("/api/travel/places", json={"name": "Paris", "country": "FR", "lat": 48.9, "lon": 2.4, "status": "been"})
    assert (mark("IT", "planned"), mark("US-12", "planned"), mark("US-06", "been")) == (204, 204, 204)
    m = get()
    assert m["countries"] == {"FR": "been", "IT": "planned", "US": "been"}
    assert m["visited"] == {"IT": "planned", "US-06": "been", "US-12": "planned"}
    assert m["totals"]["countries_been"] == 2
    assert m["from_trips"] == {"FR": "been"}
    mark("FR", "no")  # a layover
    mark("IT", "been")
    mark("US-06", None)
    assert get()["countries"] == {"IT": "been", "US": "planned"}
    mark("FR", None)
    assert get()["countries"]["FR"] == "been"
    assert [mark(c, "been") for c in ("US-03", "US-72", "fr", "USA", "US-1")] == [404, 404, 422, 422, 422]
    assert mark("IT", "maybe") == 422 and api.put("/api/travel/visited/IT", json={}).status_code == 422


def test_edit_flight_and_place(api):
    api.post("/api/travel/flights", json=FLIGHT)
    assert api.put("/api/travel/flights/1", json=FLIGHT | {"callsign": "ual9"}).json()["callsign"] == "UAL9"
    spot = {"name": "Rome", "country": "IT", "lat": 41.9, "lon": 12.5, "status": "planned"}
    api.post("/api/travel/places", json=spot)
    assert api.put("/api/travel/places/1", json=spot | {"status": "been"}).json()["status"] == "been"


def track(api):
    response = api.get("/api/travel/flights/1/live")
    assert response.status_code == 200
    return response.json()


def test_live_position(api, clock, feed):
    api.post("/api/travel/flights", json=FLIGHT)
    calls = feed(plane())
    clock("2027-01-28T16:30")
    t = track(api)
    assert (t["phase"], t["tracking"], t["progress"]) == ("en_route", "live", 0.5)
    assert t["position"]["altitude_ft"] == 35000 and "adsb.lol" in t["attribution"]
    track(api)
    assert calls == ["https://api.adsb.lol/v2/callsign/UAL1234"]  # second answer came from the cache


def test_no_lookup_long_before_or_after(api, clock, feed):
    api.post("/api/travel/flights", json=FLIGHT)
    calls = feed(plane())
    for now, phase in [("2027-01-28T12:00", "scheduled"), ("2027-01-29T02:00", "landed")]:
        clock(now)
        t = track(api)
        assert (t["phase"], t["tracking"], t["position"]) == (phase, "none", None)
    assert calls == []


def test_delayed_flight_is_still_followed(api, clock, feed):
    api.post("/api/travel/flights", json=FLIGHT)
    clock("2027-01-28T20:00")  # an hour after it should have landed
    feed(plane())
    assert track(api)["phase"] == "en_route"
    feed(plane(lat=SXM[0], lon=SXM[1], alt_baro="ground"))
    assert track(api)["phase"] == "landed"
    clock("2027-01-28T14:10")
    feed(plane(lat=ORD[0], lon=ORD[1], alt_baro="ground"))
    assert track(api)["phase"] == "scheduled"


@pytest.mark.parametrize("answer", [
    {"status": 500}, {"status": 429}, {"body": "<html>"}, {"body": "[]"}, {"body": '{"ac": null}'},
])
def test_falls_back_to_estimate(api, clock, feed, answer):
    api.post("/api/travel/flights", json=FLIGHT)
    feed(**answer)
    clock("2027-01-28T16:30")
    t = track(api)
    assert (t["phase"], t["tracking"], t["progress"]) == ("en_route", "estimated", 0.5)
    assert (t["position"]["lat"], t["position"]["lon"]) == pytest.approx(MIDDLE)
    assert t["message"]


@pytest.mark.parametrize("wrong", [
    {"flight": "UAL12"}, {"lat": None}, {"seen_pos": 900}, {"lat": 37.6, "lon": -122.4},
])
def test_ignores_wrong_or_stale_aircraft(api, clock, feed, wrong):
    api.post("/api/travel/flights", json=FLIGHT)
    feed(plane(**wrong))
    clock("2027-01-28T16:30")
    assert track(api)["tracking"] == "estimated"


def test_live_can_be_turned_off(api, clock, monkeypatch):
    monkeypatch.setenv("LIVE_FLIGHTS", "false")  # any network use would fail the test
    api.post("/api/travel/flights", json=FLIGHT)
    clock("2027-01-28T16:30")
    assert track(api)["tracking"] == "estimated"


CHICAGO = {"name": "Chicago", "region": "Illinois", "country": "US", "lat": 41.85, "lon": -87.65}
NASHVILLE = {"name": "Nashville", "region": "Tennessee", "country": "US", "lat": 36.1659, "lon": -86.7844}
SMOKIES = {"name": "Great Smoky Mountains National Park", "country": "US", "lat": 35.6, "lon": -83.5}
DRIVE = {"first_day": "2027-01-10", "last_day": "2027-01-14", "stops": [CHICAGO, NASHVILLE, SMOKIES]}


@pytest.mark.parametrize("text, name, region", [
    ("Springfield, MO", "Springfield", "Missouri"), ("springfield missouri", "Springfield", "Missouri"),
    ("st louis", "St. Louis", "Missouri"), ("New York", "New York City", "New York"),
    ("zion", "Zion National Park", "Utah"), ("zion, il", "Zion", "Illinois"),
    ("yellowstone", "Yellowstone National Park", "Wyoming"), ("gatlinburg", "Gatlinburg", "Tennessee"),
    ("Winston-Salem nc", "Winston-Salem", "North Carolina"), ("montreal", "Montréal", "Quebec"),
])
def test_town_search(api, text, name, region):
    top = api.get("/api/travel/towns", params={"q": text}).json()[0]
    assert (top["name"], top["region"]) == (name, region)


def test_town_search_without_a_match(api):
    assert api.get("/api/travel/towns", params={"q": "qqzzx"}).json() == []
    assert api.get("/api/travel/towns", params={"q": ",,"}).json() == []


def test_road_trip_makes_its_own_trip(api, clock):
    drive = api.post("/api/travel/drives", json=DRIVE | {"new_trip": "Smokies"}).json()
    assert (drive["trip_id"], drive["status"], drive["miles"]) == (1, "planned", None)
    assert drive["about_miles"] == pytest.approx(700, abs=60)  # about 690 by road
    trip = api.get("/api/travel/trips/1").json()
    assert (trip["name"], trip["start_date"], trip["end_date"]) == ("Smokies", "2027-01-10", "2027-01-14")
    assert [s["name"] for s in trip["drives"][0]["stops"]] == ["Chicago", "Nashville", SMOKIES["name"]]
    m = api.get("/api/travel/map").json()
    assert (m["next_trip"]["name"], m["countries"], m["totals"]["miles_driven"]) == ("Smokies", {"US": "planned"}, 0)
    clock("2027-01-14T18:00")
    assert api.get("/api/travel/map").json()["drives"][0]["status"] == "planned"  # still on the road
    clock("2027-01-16T18:00")
    api.put("/api/travel/drives/1", json=DRIVE | {"trip_id": 1, "miles": 712})
    m = api.get("/api/travel/map").json()
    assert (m["countries"], m["totals"]["miles_driven"], m["totals"]["flights_taken"]) == ({"US": "been"}, 712, 0)
    api.delete("/api/travel/trips/1")
    assert api.get("/api/travel/map").json()["drives"] == []


def test_drive_inside_a_longer_trip(api):
    api.post("/api/travel/trips", json=TRIP | {"start_date": "2027-01-08"})
    window = {"from": "2027-01-10", "to": "2027-01-10"}
    api.post("/api/travel/drives", json=DRIVE | {"trip_id": 1})
    assert [i["title"] for i in api.get("/api/calendar", params=window).json()] == [
        "Beach", "Drive: Chicago → Great Smoky Mountains National Park"]
    api.delete("/api/travel/drives/1")
    api.post("/api/travel/drives", json=DRIVE | {"new_trip": "Smokies"})
    assert [i["type"] for i in api.get("/api/calendar", params=window).json()] == ["trip", "trip"]  # not listed twice


@pytest.mark.parametrize("bad", [
    {}, {"new_trip": "A", "trip_id": 1}, {"new_trip": "A", "stops": [CHICAGO]},
    {"new_trip": "A", "stops": [CHICAGO, CHICAGO]}, {"new_trip": "A", "last_day": "2027-01-09"},
    {"new_trip": "A", "miles": 0}, {"new_trip": " "},
])
def test_rejects_bad_drives(api, bad):
    assert api.post("/api/travel/drives", json=DRIVE | bad).status_code == 422
    assert api.get("/api/travel/trips").json() == []


def test_drive_for_a_missing_trip(api):
    assert api.post("/api/travel/drives", json=DRIVE | {"trip_id": 9}).status_code == 404
