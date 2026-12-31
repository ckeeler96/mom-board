"""Weather for the towns she picks: forecasts from Open-Meteo, and US warnings from the National Weather Service.

Only a town's rough position (to about a kilometer) goes out. Pages always get an answer at once from
what was fetched last; fetching happens in the background.
"""
import logging
import os
import threading
import time
from datetime import datetime, timedelta

import httpx
from fastapi import APIRouter, HTTPException

from . import db, undo
from .common import get_or_404, utcnow
from .travel import Stop

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
ALERTS_URL = "https://api.weather.gov/alerts/active"
FORECAST_SECONDS, ALERT_SECONDS, RETRY_SECONDS = 20 * 60, 5 * 60, 2 * 60
TOO_OLD_SECONDS = 6 * 3600  # after this, an old forecast is worse than none
MOST_PLACES = 8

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


def _due(key: tuple, seconds: int) -> bool:
    saved = _cache.get(key)
    return saved is None or time.monotonic() - saved["tried"] > (RETRY_SECONDS if saved["failed"] else seconds)


def _wanted(places: list) -> list[tuple]:
    keys = []
    for place in places:
        spot = _spot(place)
        if _due(("forecast", *spot), FORECAST_SECONDS):
            keys.append(("forecast", *spot))
        if place["country"] == "US" and _due(("alerts", *spot), ALERT_SECONDS):
            keys.append(("alerts", *spot))
    return list(dict.fromkeys(keys))


def _fetch(keys: list[tuple]) -> None:
    try:
        for key in keys:
            kind, lat, lon = key
            saved = _cache.get(key, {"got": None, "data": None})
            try:
                data = (_forecast if kind == "forecast" else _alerts)(lat, lon)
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
