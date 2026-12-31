"""Trips, flights, drives, places and the map.

Flight times are local to each airport, as printed on a ticket. "Been" and
"planned" come from the dates; only places outside a trip carry their own status.
"""
import json
import re
from datetime import date, datetime, timedelta
from functools import cache
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

import airportsdata
from fastapi import APIRouter, HTTPException, Path
from pydantic import AfterValidator, Field, NaiveDatetime, StringConstraints, model_validator

from . import airlines, db, live, towns, undo
from .common import Body, Text, Title, get_or_404, today, utcnow
from .geo import along, distance_km

router = APIRouter(prefix="/api/travel", tags=["travel"])
UTC = ZoneInfo("UTC")
# How far outside the scheduled times to look for a live position (early or delayed flights).
# Roads bend: a drive is typically about a fifth longer than the straight line.
ROAD_FACTOR, MILES_PER_KM = 1.2, 0.621371
STATES = set(range(1, 57)) - {3, 7, 14, 43, 52}  # census numbers of the 50 states and DC
LOOK_BEFORE, LOOK_AFTER = timedelta(hours=1), timedelta(hours=6)


@cache
def airports() -> dict:
    return airportsdata.load("IATA")


def _airport(code: str) -> str:
    code = code.strip().upper()
    if code not in airports():
        raise ValueError(f"Unknown airport code: {code}")
    return code


def _compact(value: str) -> str:
    return re.sub(r"[\s-]", "", value).upper()


Airport = Annotated[str, AfterValidator(_airport)]
FlightNumber = Annotated[
    str, AfterValidator(_compact), Field(pattern=r"^\s*[A-Za-z0-9]{2}[\s-]*\d{1,4}\s*$", examples=["UA 123"])
]
Callsign = Annotated[str, AfterValidator(_compact), Field(pattern=r"^\s*[A-Za-z]{3}\d[A-Za-z0-9]{0,4}\s*$")]
Country = Annotated[str, StringConstraints(to_upper=True, pattern=r"^[A-Za-z]{2}$")]


class TripIn(Body):
    name: Title
    start_date: date
    end_date: date
    notes: Text = ""

    @model_validator(mode="after")
    def check_dates(self):
        if self.end_date < self.start_date:
            raise ValueError("The trip ends before it starts")
        return self


class FlightIn(Body):
    trip_id: int | None = None
    flight_number: FlightNumber | None = None
    callsign: Callsign | None = Field(
        None, description="Only needed when live tracking can't find the flight; e.g. UAL123"
    )
    origin: Airport
    destination: Airport
    departs_local: NaiveDatetime
    arrives_local: NaiveDatetime
    notes: Text = ""

    @model_validator(mode="after")
    def check_flight(self):
        if self.origin == self.destination:
            raise ValueError("The airports must be different")
        length = _utc(self.arrives_local, self.destination) - _utc(self.departs_local, self.origin)
        if not timedelta(0) < length <= timedelta(hours=24):
            raise ValueError("Check the times: each one should be local to its own airport")
        return self


class PlaceIn(Body):
    trip_id: int | None = None
    name: Title
    country: Country = Field(description="Two-letter country code")
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    status: Literal["been", "planned"] | None = Field(None, description="Only for places outside a trip")

    @model_validator(mode="after")
    def one_source_of_status(self):
        if (self.trip_id is None) == (self.status is None):
            raise ValueError("Give either a trip or a status (been or planned), not both")
        return self


class VisitedIn(Body):
    status: Literal["been", "planned", "no"] | None = Field(
        description="no: hidden, though a trip went there, such as a layover. null: whatever her trips say")


class Stop(Body):
    name: Title
    region: Annotated[str, StringConstraints(max_length=100)] = ""
    country: Country
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class DriveIn(Body):
    """A drive belongs to a trip: one that exists, or a new one made with the drive's dates."""

    trip_id: int | None = None
    new_trip: Title | None = None
    first_day: date
    last_day: date
    stops: list[Stop] = Field(min_length=2, max_length=40, description="In driving order, start and end included")
    miles: int | None = Field(None, ge=1, le=100_000, description="Leave out to use an estimate")
    notes: Text = ""

    @model_validator(mode="after")
    def check_drive(self):
        if (self.trip_id is None) == (self.new_trip is None):
            raise ValueError("Choose a trip, or name a new one")
        if self.last_day < self.first_day:
            raise ValueError("The drive ends before it starts")
        if any((a.lat, a.lon) == (b.lat, b.lon) for a, b in zip(self.stops, self.stops[1:])):
            raise ValueError("The same stop is listed twice in a row")
        return self


def _utc(local: datetime, code: str) -> datetime:
    return local.replace(tzinfo=ZoneInfo(airports()[code]["tz"])).astimezone(UTC)


def _point(code: str) -> tuple[float, float]:
    return airports()[code]["lat"], airports()[code]["lon"]


def _airport_out(code: str) -> dict:
    a = airports()[code]
    return {"code": code, **{k: a[k] for k in ("name", "city", "country", "lat", "lon")}, "timezone": a["tz"]}


def _trip_out(row, now: date) -> dict:
    start, end = date.fromisoformat(row["start_date"]), date.fromisoformat(row["end_date"])
    status = "upcoming" if now < start else "current" if now <= end else "past"
    return {**dict(row), "status": status, "days_until": max(0, (start - now).days)}


def _flight_out(row) -> dict:
    origin, destination = row["origin"], row["destination"]
    departs = _utc(datetime.fromisoformat(row["departs_local"]), origin)
    arrives = _utc(datetime.fromisoformat(row["arrives_local"]), destination)
    return {
        **dict(row),
        "callsign": _callsign(row),
        "origin": _airport_out(origin),
        "destination": _airport_out(destination),
        "departs_utc": departs.isoformat(),
        "arrives_utc": arrives.isoformat(),
        "duration_minutes": int((arrives - departs).total_seconds() // 60),
        "distance_km": round(distance_km(_point(origin), _point(destination))),
        "status": "been" if arrives <= utcnow() else "planned",
    }


def _drive_out(row, now: date) -> dict:
    stops = json.loads(row["stops"])
    points = [(s["lat"], s["lon"]) for s in stops]
    straight = sum(distance_km(a, b) for a, b in zip(points, points[1:])) * MILES_PER_KM
    # Rounded to tens, so it doesn't look more exact than it is.
    estimate = max(1, round(straight * ROAD_FACTOR, -1 if straight >= 25 else 0))
    return {
        **dict(row), "stops": stops, "about_miles": int(row["miles"] or estimate),
        "status": "been" if date.fromisoformat(row["last_day"]) < now else "planned",
    }


def _drives(conn) -> list[dict]:
    now = today(conn)
    return [_drive_out(r, now) for r in conn.execute("SELECT * FROM drives ORDER BY first_day, id").fetchall()]


def _save_drive(conn, body: DriveIn) -> dict:
    """Column values for the drive, making its trip first if it needs one."""
    values = body.model_dump(mode="json", exclude={"new_trip"})
    if body.new_trip:
        values["trip_id"] = db.insert(conn, "trips", {
            "name": body.new_trip, "notes": "", "start_date": values["first_day"], "end_date": values["last_day"]})
    else:
        _check_trip(conn, body.trip_id)
    return values | {"stops": json.dumps(values["stops"])}


def _callsign(row) -> str | None:
    return row["callsign"] or (row["flight_number"] and airlines.callsign(row["flight_number"]))


def _place_out(row, trips: dict[int, dict]) -> dict:
    trip = trips.get(row["trip_id"])
    status = row["status"] or ("planned" if trip["status"] == "upcoming" else "been")
    return {**dict(row), "status": status}


def _trips(conn) -> list[dict]:
    now = today(conn)
    return [_trip_out(r, now) for r in conn.execute("SELECT * FROM trips ORDER BY start_date, id").fetchall()]


def _places(conn, trips: list[dict]) -> list[dict]:
    by_id = {t["id"]: t for t in trips}
    return [_place_out(r, by_id) for r in conn.execute("SELECT * FROM places ORDER BY id")]


def _flights(conn) -> list[dict]:
    flights = [_flight_out(r) for r in conn.execute("SELECT * FROM flights")]
    return sorted(flights, key=lambda f: f["departs_utc"])


def _check_trip(conn, trip_id: int | None) -> None:
    if trip_id is not None:
        get_or_404(conn, "trips", trip_id)


@router.get("/airports")
def search_airports(q: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=60)]):
    """Up to 10 airports matching a code, city or name. An exact code comes first."""
    text = q.casefold()

    def rank(a):
        city, name = a["city"].casefold(), a["name"].casefold()
        matches = (a["iata"].casefold() == text, city == text, city.startswith(text), text in name or text in city)
        return next((i for i, hit in enumerate(matches) if hit), None)

    ranked = [(r, "International" not in a["name"], a["name"], a["iata"])
              for a in airports().values() if (r := rank(a)) is not None]
    return [_airport_out(code) for *_, code in sorted(ranked)[:10]]


@router.get("/towns")
def search_towns(q: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=60)]):
    """Up to 10 towns or US national parks. A state can follow a comma: Springfield, MO."""
    return towns.search(q)


@router.get("/trips")
def list_trips():
    with db.tx(write=False) as conn:
        return _trips(conn)


@router.post("/trips", status_code=201)
def create_trip(body: TripIn):
    with db.tx() as conn:
        trip_id = db.insert(conn, "trips", body.model_dump(mode="json"))
        return _trip_out(get_or_404(conn, "trips", trip_id), today(conn))


@router.get("/trips/{trip_id}")
def get_trip(trip_id: int):
    """The trip with its flights, drives and places."""
    with db.tx(write=False) as conn:
        trip = _trip_out(get_or_404(conn, "trips", trip_id), today(conn))
        return {
            **trip,
            "flights": [f for f in _flights(conn) if f["trip_id"] == trip_id],
            "drives": [d for d in _drives(conn) if d["trip_id"] == trip_id],
            "places": [p for p in _places(conn, _trips(conn)) if p["trip_id"] == trip_id],
        }


@router.put("/trips/{trip_id}")
def replace_trip(trip_id: int, body: TripIn):
    with db.tx() as conn:
        get_or_404(conn, "trips", trip_id)
        db.update(conn, "trips", trip_id, body.model_dump(mode="json"))
        return _trip_out(get_or_404(conn, "trips", trip_id), today(conn))


@router.delete("/trips/{trip_id}")
def delete_trip(trip_id: int):
    """Also deletes the trip's flights, drives and places."""
    with db.tx() as conn:
        get_or_404(conn, "trips", trip_id)
        return undo.remove(conn, "trips", "id = ?", [trip_id])


@router.get("/flights")
def list_flights():
    with db.tx(write=False) as conn:
        return _flights(conn)


@router.post("/flights", status_code=201)
def create_flight(body: FlightIn):
    with db.tx() as conn:
        _check_trip(conn, body.trip_id)
        flight_id = db.insert(conn, "flights", body.model_dump(mode="json"))
        return _flight_out(get_or_404(conn, "flights", flight_id))


@router.put("/flights/{flight_id}")
def replace_flight(flight_id: int, body: FlightIn):
    with db.tx() as conn:
        get_or_404(conn, "flights", flight_id)
        _check_trip(conn, body.trip_id)
        db.update(conn, "flights", flight_id, body.model_dump(mode="json"))
        return _flight_out(get_or_404(conn, "flights", flight_id))


@router.delete("/flights/{flight_id}")
def delete_flight(flight_id: int):
    with db.tx() as conn:
        get_or_404(conn, "flights", flight_id)
        return undo.remove(conn, "flights", "id = ?", [flight_id])


@router.get("/flights/{flight_id}/live")
def track_flight(flight_id: int):
    """Where the plane is now. `tracking` says how we know:
    live = received from the aircraft; estimated = worked out from the schedule; none = not in the air."""
    with db.tx(write=False) as conn:
        row = get_or_404(conn, "flights", flight_id)
    origin, destination = _point(row["origin"]), _point(row["destination"])
    departs = _utc(datetime.fromisoformat(row["departs_local"]), row["origin"])
    arrives = _utc(datetime.fromisoformat(row["arrives_local"]), row["destination"])
    now = utcnow()
    result = {"flight_id": flight_id, "tracking": "none", "position": None, "message": None}

    if departs - LOOK_BEFORE <= now <= arrives + LOOK_AFTER:
        callsign = _callsign(row)
        if not live.enabled():
            result["message"] = "Live tracking is turned off"
        elif not callsign:
            result["message"] = "Add a flight number or callsign to track this flight live"
        else:
            try:
                position = _on_route(live.positions(callsign), origin, destination)
            except live.Unavailable:
                position = None
                result["message"] = "The live tracking service can't be reached right now"
            if position:
                flown, left = (distance_km(p, (position["lat"], position["lon"])) for p in (origin, destination))
                phase = "en_route" if not position["on_ground"] else "scheduled" if flown < left else "landed"
                return result | {
                    "phase": phase, "tracking": "live", "position": position,
                    "progress": round(flown / (flown + left), 3), "attribution": live.ATTRIBUTION,
                }
            result["message"] = result["message"] or "No live signal from this flight right now"

    progress = min(1.0, max(0.0, (now - departs) / (arrives - departs)))
    result |= {"phase": "scheduled" if now < departs else "landed" if now >= arrives else "en_route",
               "progress": round(progress, 3)}
    if result["phase"] == "en_route":
        lat, lon = along(origin, destination, progress)
        result |= {"tracking": "estimated", "position": {"lat": lat, "lon": lon}}
    return result


def _on_route(found: list[dict], origin, destination) -> dict | None:
    """Airlines reuse a flight number for several legs a day, so ignore planes far off this route."""
    def detour(p):
        here = p["lat"], p["lon"]
        return distance_km(origin, here) + distance_km(here, destination)

    best = min(found, key=detour, default=None)
    limit = 1.3 * distance_km(origin, destination) + 300
    return best if best and detour(best) <= limit else None


@router.post("/drives", status_code=201)
def create_drive(body: DriveIn):
    with db.tx() as conn:
        drive_id = db.insert(conn, "drives", _save_drive(conn, body))
        return _drive_out(get_or_404(conn, "drives", drive_id), today(conn))


@router.put("/drives/{drive_id}")
def replace_drive(drive_id: int, body: DriveIn):
    with db.tx() as conn:
        get_or_404(conn, "drives", drive_id)
        db.update(conn, "drives", drive_id, _save_drive(conn, body))
        return _drive_out(get_or_404(conn, "drives", drive_id), today(conn))


@router.delete("/drives/{drive_id}")
def delete_drive(drive_id: int):
    """The trip it belongs to stays."""
    with db.tx() as conn:
        get_or_404(conn, "drives", drive_id)
        return undo.remove(conn, "drives", "id = ?", [drive_id])


@router.get("/places")
def list_places():
    with db.tx(write=False) as conn:
        return _places(conn, _trips(conn))


@router.post("/places", status_code=201)
def create_place(body: PlaceIn):
    with db.tx() as conn:
        _check_trip(conn, body.trip_id)
        place_id = db.insert(conn, "places", body.model_dump())
        return next(p for p in _places(conn, _trips(conn)) if p["id"] == place_id)


@router.put("/places/{place_id}")
def replace_place(place_id: int, body: PlaceIn):
    with db.tx() as conn:
        get_or_404(conn, "places", place_id)
        _check_trip(conn, body.trip_id)
        db.update(conn, "places", place_id, body.model_dump())
        return next(p for p in _places(conn, _trips(conn)) if p["id"] == place_id)


@router.delete("/places/{place_id}")
def delete_place(place_id: int):
    with db.tx() as conn:
        get_or_404(conn, "places", place_id)
        return undo.remove(conn, "places", "id = ?", [place_id])


@router.put("/visited/{code}", status_code=204)
def mark_visited(code: Annotated[str, Path(pattern=r"^([A-Z]{2}|US-\d\d)$")], body: VisitedIn):
    """A country by its two letters, or a US state by its number in the census (US-12 is Florida)."""
    if "-" in code and int(code[3:]) not in STATES:
        raise HTTPException(404, "Unknown place")
    with db.tx() as conn:
        conn.execute("DELETE FROM visited WHERE code = ?", [code])
        if body.status:
            db.insert(conn, "visited", {"code": code, "status": body.status})


@router.get("/map")
def travel_map():
    """Everything the globe needs: flight routes, drives, places, countries, the next trip and totals."""
    with db.tx(write=False) as conn:
        trips, flights = _trips(conn), _flights(conn)
        drives, places = _drives(conn), _places(conn, trips)
        visited = {r["code"]: r["status"] for r in conn.execute("SELECT * FROM visited ORDER BY code")}
    seen = [(p["country"], p["status"]) for p in places]
    seen += [(f[end]["country"], f["status"]) for f in flights for end in ("origin", "destination")]
    seen += [(s["country"], d["status"]) for d in drives for s in d["stops"]]
    countries = {}
    for country, status in seen:
        if countries.get(country) != "been":
            countries[country] = status
    from_trips = dict(countries)
    # What she marked on the map herself wins over what her trips say. A state counts for its country.
    for code, status in visited.items():
        if "-" not in code:
            countries.pop(code, None)
            if status != "no":
                countries[code] = status
    for code, status in visited.items():
        if "-" in code and status != "no" and countries.get("US") != "been":
            countries["US"] = status
    flown = [f for f in flights if f["status"] == "been"]
    return {
        "routes": flights,
        "drives": drives,
        "places": places,
        "countries": countries,
        "visited": visited,
        "from_trips": from_trips,
        "next_trip": next((t for t in trips if t["status"] == "upcoming"), None),
        "totals": {
            "flights_taken": len(flown),
            "km_flown": sum(f["distance_km"] for f in flown),
            "miles_driven": sum(d["about_miles"] for d in drives if d["status"] == "been"),
            "countries_been": sum(s == "been" for s in countries.values()),
        },
    }


def calendar_items(conn, first: date, last: date) -> list[dict]:
    trips = _trips(conn)
    items = [
        {"type": "trip", "id": t["id"], "title": t["name"], "all_day": True,
         "start": f"{t['start_date']}T00:00:00", "end": f"{t['end_date']}T00:00:00"}
        for t in trips
        if t["start_date"] <= last.isoformat() and t["end_date"] >= first.isoformat()
    ]
    trip_dates = {t["id"]: (t["start_date"], t["end_date"]) for t in trips}
    items += [
        {"type": "drive", "id": d["id"], "trip_id": d["trip_id"], "all_day": True,
         "title": f"Drive: {d['stops'][0]['name']} → {d['stops'][-1]['name']}",
         "start": f"{d['first_day']}T00:00:00", "end": f"{d['last_day']}T00:00:00"}
        for d in _drives(conn)
        if d["first_day"] <= last.isoformat() and d["last_day"] >= first.isoformat()
        # A trip that is all one drive already shows on those days.
        and (d["first_day"], d["last_day"]) != trip_dates[d["trip_id"]]
    ]
    for f in _flights(conn):
        # Crossing the date line eastward, a flight can land on an earlier local date.
        days = sorted([f["departs_local"][:10], f["arrives_local"][:10]])
        if days[0] <= last.isoformat() and days[1] >= first.isoformat():
            route = f"{f['origin']['code']} → {f['destination']['code']}"
            items.append({
                "type": "flight", "id": f["id"], "trip_id": f["trip_id"], "all_day": False,
                "title": f"{f['flight_number']} {route}" if f["flight_number"] else route,
                "start": f["departs_local"], "end": f["arrives_local"],
                "start_timezone": f["origin"]["timezone"], "end_timezone": f["destination"]["timezone"],
            })
    return items
