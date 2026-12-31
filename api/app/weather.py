"""Weather for the towns she picks: forecasts from Open-Meteo, and US warnings from the National Weather Service.

For garden tips it also works out a town's usual frost dates, once a year, from past nightly lows.
Only a town's rough position (to about a kilometer) goes out. Pages always get an answer at once from
what was fetched last; fetching happens in the background.
"""
import json
import logging
import os
import threading
import time
from datetime import date, datetime, timedelta
from statistics import median

import httpx
from fastapi import APIRouter, HTTPException

from . import db, undo
from .common import get_or_404, save_setting, setting, utcnow
from .travel import Stop

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
PAST_URL = "https://archive-api.open-meteo.com/v1/archive"
ALERTS_URL = "https://api.weather.gov/alerts/active"
FORECAST_SECONDS, ALERT_SECONDS, RETRY_SECONDS = 20 * 60, 5 * 60, 2 * 60
TOO_OLD_SECONDS = 6 * 3600  # after this, an old forecast is worse than none
MOST_PLACES = 8
WINTERS = 10  # how many to average for the frost dates
FROST_RETRY_SECONDS = 3600

FIELDS = {
    "current": "temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,wind_speed_10m",
    "hourly": "temperature_2m,precipitation_probability,weather_code,is_day",
    "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,"
             "uv_index_max,wind_speed_10m_max,sunrise,sunset",
    "temperature_unit": "fahrenheit", "wind_speed_unit": "mph", "timezone": "auto", "forecast_days": 10,
}

log = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/weather", tags=["weather"])
_lock = threading.Lock()
# (kind, lat, lon) -> {"tried": time, "got": time, "failed": bool, "data": ...}
_cache: dict[tuple, dict] = {}


def enabled() -> bool:
    return os.environ.get("WEATHER", "true").lower() == "true"


def _spot(place) -> tuple[float, float]:
    return round(place["lat"], 2), round(place["lon"], 2)


def _get(url: str, params: dict) -> dict:
    response = httpx.get(url, params=params, timeout=12, follow_redirects=True, headers={"User-Agent": "personal-dashboard"})
    response.raise_for_status()
    return response.json()


def _table(columns: dict, names: dict[str, str]) -> list[dict]:
    """Open-Meteo sends one list per measurement; this makes one row per hour or day."""
    return [dict(zip(names.values(), row)) for row in zip(*(columns[n] for n in names), strict=True)]


def _forecast(lat: float, lon: float) -> dict:
    found = _get(FORECAST_URL, {"latitude": lat, "longitude": lon} | FIELDS)
    now = found["current"]
    return {
        "offset": int(found["utc_offset_seconds"]),
        "now": {"temp": float(now["temperature_2m"]), "feels": now["apparent_temperature"], "humidity": now["relative_humidity_2m"],
                "wind": now["wind_speed_10m"], "code": int(now["weather_code"]), "is_day": bool(now["is_day"])},
        "hours": _table(found["hourly"], {"time": "time", "temperature_2m": "temp", "precipitation_probability": "rain",
                                          "weather_code": "code", "is_day": "is_day"}),
        "days": _table(found["daily"], {"time": "day", "weather_code": "code", "temperature_2m_max": "high",
                                        "temperature_2m_min": "low", "precipitation_probability_max": "rain", "uv_index_max": "uv",
                                        "wind_speed_10m_max": "wind", "sunrise": "sunrise", "sunset": "sunset"}),
    }


def _alerts(lat: float, lon: float) -> list[dict]:
    found = {}
    for feature in _get(ALERTS_URL, {"point": f"{lat},{lon}", "status": "actual"})["features"]:
        p = feature["properties"]
        if p["messageType"] != "Cancel":
            found.setdefault(p["event"], {
                "event": p["event"], "severe": p["severity"] in ("Severe", "Extreme"), "headline": p["headline"] or p["event"],
                "details": p["description"] or "", "advice": p["instruction"] or "", "until": p["ends"] or p["expires"]})
    return sorted(found.values(), key=lambda a: not a["severe"])


def _last_winter() -> int:
    """The year in which the last finished winter ended. Winters are counted from August 1 to July 31."""
    now = utcnow()
    return now.year if (now.month, now.day) >= (8, 10) else now.year - 1  # past days arrive about a week late


def _frost(lat: float, lon: float) -> dict:
    """The usual first and last frost ("10-29", "04-08"), or both null where most winters have none."""
    through = _last_winter()
    nights = _get(PAST_URL, {"latitude": lat, "longitude": lon, "daily": "temperature_2m_min", "temperature_unit": "fahrenheit",
                             "timezone": "auto", "start_date": f"{through - WINTERS}-08-01", "end_date": f"{through}-07-31"})
    freezing = 0 if "C" in nights["daily_units"]["temperature_2m_min"] else 32
    nights = nights["daily"]
    lows = [(date.fromisoformat(day), low) for day, low in zip(nights["time"], nights["temperature_2m_min"], strict=True) if low is not None]
    if len(lows) < WINTERS * 350:
        raise ValueError("too many nights are missing")
    frosts: dict[int, list[int]] = {}
    for day, low in lows:
        if low <= freezing:
            began = day.year if day.month >= 8 else day.year - 1
            frosts.setdefault(began, []).append((day - date(began, 8, 1)).days)
    found = {"through": through, "first": None, "last": None}
    if len(frosts) > WINTERS / 2:
        for name, pick in (("first", min), ("last", max)):
            usual = date(2001, 8, 1) + timedelta(days=round(median(pick(days) for days in frosts.values())))
            found[name] = usual.strftime("%m-%d")
    return found


def _frost_key(lat: float, lon: float) -> str:
    return f"frost {lat} {lon}"


def _due(key: tuple, seconds: int, retry: int = RETRY_SECONDS) -> bool:
    saved = _cache.get(key)
    return saved is None or time.monotonic() - saved["tried"] > (retry if saved["failed"] else seconds)


def _wanted(places: list) -> list[tuple]:
    keys = []
    for place in places:
        spot = _spot(place)
        if _due(("forecast", *spot), FORECAST_SECONDS):
            keys.append(("forecast", *spot))
        if place["country"] == "US" and _due(("alerts", *spot), ALERT_SECONDS):
            keys.append(("alerts", *spot))
    # Garden tips are for the main town only, and the seasons they count on are the northern ones.
    if places and places[0]["lat"] >= 20 and (places[0]["frost"] or {}).get("through") != _last_winter():
        key = ("frost", *_spot(places[0]))
        if _due(key, FROST_RETRY_SECONDS, FROST_RETRY_SECONDS):
            keys.append(key)
    return list(dict.fromkeys(keys))


def _fetch(keys: list[tuple]) -> None:
    try:
        for key in keys:
            kind, lat, lon = key
            saved = _cache.get(key, {"got": None, "data": None})
            try:
                data = {"forecast": _forecast, "alerts": _alerts, "frost": _frost}[kind](lat, lon)
                if kind == "frost":  # kept, so it's asked for only once a year
                    with db.tx() as conn:
                        save_setting(conn, _frost_key(lat, lon), json.dumps(data))
                _cache[key] = {"tried": time.monotonic(), "got": time.monotonic(), "failed": False, "data": data}
            except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError) as error:
                log.warning("Weather lookup failed (%s): %s", kind, type(error).__name__)
                _cache[key] = saved | {"tried": time.monotonic(), "failed": True}
    finally:
        _lock.release()


def _shown(place) -> dict:
    """The saved forecast, cut to start at the present hour in that town."""
    spot = _spot(place)
    saved, warned = _cache.get(("forecast", *spot)), _cache.get(("alerts", *spot))
    out = dict(place) | {"forecast": None, "failed": bool(saved and saved["failed"]), "alerts": [], "alerts_known": place["country"] != "US"}
    if warned and warned["got"] is not None and time.monotonic() - warned["got"] < 3 * ALERT_SECONDS:
        out["alerts_known"] = True
        out["alerts"] = [a for a in warned["data"] if not a["until"] or datetime.fromisoformat(a["until"]) > utcnow()]
    elif warned is None and place["country"] == "US":
        out["alerts_known"] = None  # still on the first look
    if saved and saved["got"] is not None and time.monotonic() - saved["got"] < TOO_OLD_SECONDS:
        data = saved["data"]
        local = (utcnow() + timedelta(seconds=data["offset"])).replace(tzinfo=None).isoformat()
        out["forecast"] = {
            "now": data["now"], "minutes_old": int((time.monotonic() - saved["got"]) // 60),
            "hours": [h for h in data["hours"] if h["time"][:13] >= local[:13]][:24],
            "days": [d for d in data["days"] if d["day"] >= local[:10]],
        }
    return out


@router.get("")
def weather():
    """Every chosen town, the main one first. `checking` means newer numbers are on their way."""
    with db.tx(write=False) as conn:
        places = [dict(r) for r in conn.execute("SELECT * FROM weather_places ORDER BY seq, id")]
        for place in places:
            place["frost"] = json.loads(setting(conn, _frost_key(*_spot(place))) or "null")
    if not enabled():
        return {"enabled": False, "places": [], "checking": False}
    if (keys := _wanted(places)) and _lock.acquire(blocking=False):
        threading.Thread(target=_fetch, args=[keys], daemon=True).start()
    return {"enabled": True, "places": [_shown(p) for p in places], "checking": _lock.locked()}


@router.post("/places", status_code=201)
def add_place(body: Stop):
    with db.tx() as conn:
        places = conn.execute("SELECT * FROM weather_places").fetchall()
        if any(_spot(p) == (round(body.lat, 2), round(body.lon, 2)) for p in places):
            raise HTTPException(409, f"{body.name} is already here")
        if len(places) >= MOST_PLACES:
            raise HTTPException(422, f"Up to {MOST_PLACES} places fit. Remove one first")
        seq = max((p["seq"] for p in places), default=0) + 1
        place_id = db.insert(conn, "weather_places", body.model_dump() | {"seq": seq})
        return dict(get_or_404(conn, "weather_places", place_id))


@router.post("/places/{place_id}/main", status_code=204)
def make_main(place_id: int):
    """Show this town first, and on Home."""
    with db.tx() as conn:
        get_or_404(conn, "weather_places", place_id)
        conn.execute("UPDATE weather_places SET seq = (SELECT min(seq) - 1 FROM weather_places) WHERE id = ?", [place_id])


@router.delete("/places/{place_id}")
def remove_place(place_id: int):
    with db.tx() as conn:
        get_or_404(conn, "weather_places", place_id)
        return undo.remove(conn, "weather_places", "id = ?", [place_id])
