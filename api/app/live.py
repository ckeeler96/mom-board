"""Live aircraft positions from adsb.lol, a free community feed (data licensed ODbL 1.0).

Coverage depends on volunteer receivers, so gaps are normal, mostly over oceans.
Callers must handle None.
"""
import logging
import os
import threading
import time

import httpx

URL = "https://api.adsb.lol/v2/callsign/"
ATTRIBUTION = "Live positions: adsb.lol contributors (ODbL)"
CACHE_SECONDS = 30
MAX_AGE_SECONDS = 120

log = logging.getLogger("uvicorn.error")
_cache: dict[str, tuple[float, list[dict]]] = {}
_lock = threading.Lock()


class Unavailable(Exception):
    pass


def enabled() -> bool:
    return os.environ.get("LIVE_FLIGHTS", "true").lower() == "true"


def _fetch(callsign: str) -> list[dict]:
    try:
        response = httpx.get(URL + callsign, timeout=8, headers={"User-Agent": "trip-dashboard"})
        response.raise_for_status()
        return [_parse(a) for a in response.json().get("ac") or [] if _usable(a, callsign)]
    except (httpx.HTTPError, ValueError, TypeError, AttributeError) as error:
        log.warning("Live flight lookup failed: %r", error)
        raise Unavailable from error


def _usable(aircraft: dict, callsign: str) -> bool:
    return (
        (aircraft.get("flight") or "").strip() == callsign
        and isinstance(aircraft.get("lat"), (int, float))
        and isinstance(aircraft.get("lon"), (int, float))
        and aircraft.get("seen_pos", 0) <= MAX_AGE_SECONDS
    )


def _parse(aircraft: dict) -> dict:
    altitude = aircraft.get("alt_baro")
    on_ground = altitude == "ground"
    return {
        "lat": aircraft["lat"],
        "lon": aircraft["lon"],
        "on_ground": on_ground,
        "altitude_ft": 0 if on_ground else altitude,
        "speed_kt": aircraft.get("gs"),
        "heading": aircraft.get("track"),
        "aircraft_type": aircraft.get("t"),
        "registration": aircraft.get("r"),
    }


def positions(callsign: str) -> list[dict]:
    """Aircraft now using this callsign. Failures are cached too, so an outage isn't hammered."""
    with _lock:
        saved = _cache.get(callsign)
        if saved is None or time.monotonic() - saved[0] > CACHE_SECONDS:
            try:
                found = _fetch(callsign)
            except Unavailable:
                found = None
            saved = _cache[callsign] = (time.monotonic(), found)
    if saved[1] is None:
        raise Unavailable
    return saved[1]
