import time
from datetime import date, timedelta

import httpx
import pytest

from app import weather

NASHVILLE = {"name": "Nashville", "region": "Tennessee", "country": "US", "lat": 36.16589, "lon": -86.78444}
ATHENS = {"name": "Athens", "region": "Attica", "country": "GR", "lat": 37.98376, "lon": 23.72784}


def forecast(offset=-21600):
    hours = [f"2027-01-0{d}T{h:02}:00" for d in (1, 2, 3) for h in range(24)]
    days = ["2027-01-01", "2027-01-02", "2027-01-03"]
    return {
        "utc_offset_seconds": offset,
        "current": {"temperature_2m": 39.4, "apparent_temperature": 33.3, "relative_humidity_2m": 67, "is_day": 1,
                    "weather_code": 61, "wind_speed_10m": 4.5},
        "hourly": {"time": hours, "temperature_2m": [40.0] * 72, "precipitation_probability": [None] + [55] * 71,
                   "weather_code": [61] * 72, "is_day": [1] * 72},
        "daily": {"time": days, "weather_code": [61, 3, 0], "temperature_2m_max": [46.2, 50, 51], "temperature_2m_min": [32, 33, 34],
                  "precipitation_probability_max": [70, 0, 0], "uv_index_max": [1.8, 3, 3], "wind_speed_10m_max": [8, 9, 10],
                  "sunrise": [f"{d}T06:57" for d in days], "sunset": [f"{d}T16:40" for d in days]},
    }


def alert(event="Winter Storm Warning", severity="Severe", until="2027-01-02T07:00:00-06:00", **changes):
    return {"properties": {"event": event, "severity": severity, "headline": f"{event} issued", "description": "Snow.",
                           "instruction": None, "ends": until, "expires": until, "messageType": "Alert"} | changes}


def nights(start, end, frosty=lambda d: d.month in (11, 12, 1, 2, 3) or (d.month, d.day) in ((10, 29), (4, 8))):
    days = [date.fromisoformat(start) + timedelta(days=n) for n in range((date.fromisoformat(end) - date.fromisoformat(start)).days + 1)]
    return {"daily_units": {"temperature_2m_min": "°F"}, "daily": {"time": [d.isoformat() for d in days], "temperature_2m_min": [30.5 if frosty(d) else 45.0 for d in days]}}


@pytest.fixture
def service(monkeypatch):
    calls = []
    state = {"forecast": forecast(), "alerts": {"features": []}, "status": 200, "past": nights, "past_calls": []}

    def get(url, params, **kwargs):
        if url == weather.PAST_URL:
            state["past_calls"].append(params)
            return httpx.Response(state["status"], request=httpx.Request("GET", url), json=state["past"](params["start_date"], params["end_date"]))
        calls.append((url, params))
        return httpx.Response(state["status"], request=httpx.Request("GET", url),
                              json=state["forecast" if "open-meteo" in url else "alerts"])
    monkeypatch.setattr(weather.httpx, "get", get)
    weather._cache.clear()
    yield state, calls
    weather._cache.clear()


def ask(api):
    for _ in range(300):
        body = api.get("/api/weather").json()
        if not body["checking"]:
            return body["places"]
        time.sleep(0.01)
    raise AssertionError("still checking")


def age(kind, seconds):
    for key, saved in weather._cache.items():
        if key[0] == kind:
            saved["tried"] -= seconds
            if saved["got"] is not None:
                saved["got"] -= seconds


def test_forecast_starts_now_in_that_town(api, service):
    _, calls = service
    assert ask(api) == [] and calls == []
    assert api.post("/api/weather/places", json=NASHVILLE).status_code == 201
    [place] = ask(api)
    f = place["forecast"]
    assert (place["name"], round(f["now"]["temp"]), f["now"]["code"], f["now"]["is_day"]) == ("Nashville", 39, 61, True)
    assert (f["hours"][0]["time"], len(f["hours"]), len(f["days"])) == ("2027-01-01T12:00", 24, 3)  # 18:00 UTC
    assert f["days"][0] | {"wind": 0} == {"day": "2027-01-01", "code": 61, "high": 46.2, "low": 32, "rain": 70, "uv": 1.8, "wind": 0,
                                          "sunrise": "2027-01-01T06:57", "sunset": "2027-01-01T16:40"}
    assert calls[0][1]["latitude"] == 36.17 and calls[1][1]["point"] == "36.17,-86.78"  # only roughly where
    ask(api)
    assert len(calls) == 2  # kept, not asked again


def test_days_follow_the_town_not_the_laptop(api, service, clock):
    service[0]["forecast"] = forecast(offset=7200)
    api.post("/api/weather/places", json=ATHENS)
    clock("2027-01-01T22:30")
    [place] = ask(api)
    assert (place["forecast"]["days"][0]["day"], place["forecast"]["hours"][0]["time"]) == ("2027-01-02", "2027-01-02T00:00")
    assert (place["alerts"], place["alerts_known"], len(service[1])) == ([], True, 1)  # no US warnings abroad


def test_warnings(api, service, clock):
    state, _ = service
    state["alerts"] = {"features": [alert("Wind Advisory", "Moderate"), alert(), alert(), alert("Flood Watch", messageType="Cancel")]}
    api.post("/api/weather/places", json=NASHVILLE)
    [place] = ask(api)
    assert [(a["event"], a["severe"]) for a in place["alerts"]] == [("Winter Storm Warning", True), ("Wind Advisory", False)]
    clock("2027-01-02T14:00")
    assert ask(api)[0]["alerts"] == []  # over
    state["alerts"] = {"features": [alert("Tornado Warning", "Extreme", until="2027-01-02T20:00:00+00:00")]}
    age("alerts", 301)
    assert ask(api)[0]["alerts"][0]["event"] == "Tornado Warning"


def test_outage_keeps_recent_numbers_and_is_honest_about_warnings(api, service):
    state, calls = service
    api.post("/api/weather/places", json=NASHVILLE)
    ask(api)
    state["status"] = 503
    age("forecast", 1300)
    age("alerts", 1300)
    [place] = ask(api)
    assert place["forecast"]["minutes_old"] == 21 and place["failed"] is True
    assert (place["alerts"], place["alerts_known"]) == ([], False)
    tries = len(calls)
    ask(api)
    assert len(calls) == tries  # doesn't hammer a service that is down
    age("forecast", 6 * 3600)
    assert ask(api)[0]["forecast"] is None


def test_odd_answers_do_no_harm(api, service):
    service[0].update(forecast={"error": True}, alerts={"features": [{"properties": {}}]})
    api.post("/api/weather/places", json=NASHVILLE)
    [place] = ask(api)
    assert (place["forecast"], place["failed"], place["alerts_known"]) == (None, True, False)


def test_choosing_places(api, service):
    a = api.post("/api/weather/places", json=NASHVILLE).json()["id"]
    b = api.post("/api/weather/places", json=ATHENS).json()["id"]
    assert api.post("/api/weather/places", json=NASHVILLE).status_code == 409
    assert api.post(f"/api/weather/places/{b}/main").status_code == 204
    assert [p["id"] for p in ask(api)] == [b, a]
    gone = api.delete(f"/api/weather/places/{b}").json()
    assert [p["id"] for p in ask(api)] == [a]
    api.post(f"/api/undo/{gone['undo']}")
    assert [p["id"] for p in ask(api)] == [b, a]
    for n in range(6):
        assert api.post("/api/weather/places", json=ATHENS | {"lat": 10 + n}).status_code == 201
    assert api.post("/api/weather/places", json=ATHENS | {"lat": 50}).status_code == 422
    assert api.post("/api/weather/places/99/main").status_code == 404


def test_can_be_turned_off(api, service, monkeypatch):
    api.post("/api/weather/places", json=NASHVILLE)
    monkeypatch.setenv("WEATHER", "false")
    assert api.get("/api/weather").json() == {"enabled": False, "places": [], "checking": False}
    assert service[1] == []


def test_usual_frost_dates_for_the_main_town_once_a_year(api, service, clock):
    state, _ = service
    clock("2027-01-01T18:00")
    api.post("/api/weather/places", json=NASHVILLE)
    api.post("/api/weather/places", json=ATHENS)
    first, second = ask(api)
    assert first["frost"] == {"through": 2026, "first": "10-29", "last": "04-08"} and second["frost"] is None
    [asked] = state["past_calls"]
    assert (asked["latitude"], asked["start_date"], asked["end_date"]) == (36.17, "2016-08-01", "2026-07-31")
    weather._cache.clear()  # as after a restart
    ask(api)
    assert len(state["past_calls"]) == 1
    clock("2027-08-12T18:00")
    age("frost", 10**8)
    ask(api)
    assert len(state["past_calls"]) == 2 and ask(api)[0]["frost"]["through"] == 2027


def test_no_frost_dates_where_it_rarely_freezes(api, service):
    state, _ = service
    state["past"] = lambda a, b: nights(a, b, lambda d: d.year == 2020 and d.month == 1)
    api.post("/api/weather/places", json=ATHENS)
    frost = ask(api)[0]["frost"]
    assert (frost["first"], frost["last"]) == (None, None)


def test_frost_lookup_that_fails_leaves_the_weather_alone(api, service):
    state, _ = service
    state["past"] = lambda a, b: {"daily_units": {"temperature_2m_min": "°F"}, "daily": {"time": ["2026-01-01"], "temperature_2m_min": [None]}}
    api.post("/api/weather/places", json=NASHVILLE)
    [place] = ask(api)
    assert place["frost"] is None and place["forecast"] and not place["failed"]
    age("frost", 1800)
    ask(api)
    assert len(state["past_calls"]) == 1  # an hour before trying again
