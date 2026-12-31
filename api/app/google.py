"""Google Calendar beside the board's own events. Off until it's connected in Settings.

Events come in and are kept, so they show without internet. The only things sent to Google are the sign-in details it
issued, the dates wanted, and changes made here to events on a Google calendar. The board's own events are never sent.

All of a request's conversation with Google comes before anything is stored: the iPad app starts a request over each time
Google answers (see ipad/bridge.py).
"""
import base64
import hashlib
import hmac
import html
import json
import logging
import re
import secrets
import time
from datetime import date, datetime, timedelta
from typing import Annotated, Literal
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import Field, NaiveDatetime, StringConstraints

from . import db
from .common import Body, hidden_tabs, save_setting, setting, today, utcnow
from .events import EventIn, Recurrence

AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth"
OAUTH = "https://oauth2.googleapis.com/"
DATA = "https://www.googleapis.com/calendar/v3/"
SCOPES = ("https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.calendarlist.readonly")

CHECK_EVERY = timedelta(minutes=5)
SIGN_IN_SECONDS = 30 * 60
MAX_PAGES = 20
FIELDS = ("id,status,summary,description,location,start,end,recurrence,recurringEventId,eventType,visibility,locked,"
          "organizer(self),attendees(self,resource),attendeesOmitted,guestsCanModify")
DAYS = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")

# Setting names. Backups leave these out; see backup.py.
APP, TOKENS, SIGN_IN, STATUS = PRIVATE = ("google_app", "google_tokens", "google_sign_in", "google_status")
TABLES = ("google_events", "google_calendars")

router = APIRouter(prefix="/api/google", tags=["google"])
log = logging.getLogger("uvicorn.error")

Credential = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300, pattern=r"^\S+$")]


class Problem(Exception):
    """Something to show on the board, in plain words."""

    status = 502


class SignedOut(Problem):
    def __init__(self):
        super().__init__("Google ended the connection. Sign in again in Settings.")


class Gone(Problem):
    status = 404

    def __init__(self):
        super().__init__("That event is no longer on the Google calendar.")


class Refused(Problem):
    status = 422


class GoogleApp(Body):
    client_id: Credential
    client_secret: Credential


class Connect(Body):
    redirect: str = Field(max_length=300, pattern=r"^(https://|http://localhost[:/])[^?#\s]+$", description="Where the board is open")
    app: GoogleApp | None = Field(None, description="Leave out to use the details already saved")


class Finish(Body):
    code: str = Field(min_length=1, max_length=2000)
    state: str = Field(min_length=1, max_length=200)


class Check(Body):
    now: bool = Field(False, description="Even if it was checked a moment ago")


class Disconnect(Body):
    forget_app: bool = False


class Shown(Body):
    id: str
    shown: bool


class NewEvent(EventIn):
    calendar: str
    key: str = Field(pattern=r"^[0-9a-f]{32}$", description="Made up by the page, so sending it twice can't add it twice")


class Change(EventIn):
    series: bool = Field(False, description="Every date of a repeating event, not just this one")


class Move(Body):
    start: NaiveDatetime


def _load(conn, key: str) -> dict:
    return json.loads(setting(conn, key) or "{}")


def _forget(conn, *keys: str) -> None:
    conn.executemany("DELETE FROM settings WHERE key = ?", [[k] for k in keys])


def _zone(conn) -> ZoneInfo:
    return ZoneInfo(setting(conn, "timezone"))


# ---------- Talking to Google ----------

def _send(method: str, url: str, **kwargs) -> httpx.Response:
    try:
        response = httpx.request(method, url, timeout=20, **kwargs)
    except httpx.HTTPError as error:
        log.warning("Google request failed: %s", type(error).__name__)
        raise Problem("Couldn't reach Google. Check the internet connection, then try again.") from None
    if response.status_code == 429 or response.status_code >= 500:
        raise Problem("Google is having trouble right now. Try again in a few minutes.")
    return response


def _json(response: httpx.Response) -> dict:
    try:
        reply = response.json()
    except ValueError:
        reply = None
    return reply if isinstance(reply, dict) else {}


def _request_tokens(app: dict, grant: dict) -> dict:
    response = _send("POST", OAUTH + "token", data={**grant, **app})
    reply = _json(response)
    if response.status_code != 200:
        log.warning("Google refused the sign-in: %s", response.status_code)
        if reply.get("error") in ("invalid_client", "unauthorized_client"):
            raise Refused("Google didn't accept the Client ID or Client secret. Start over and copy them again.")
        raise SignedOut
    try:
        return {"access": str(reply["access_token"]), "refresh": reply.get("refresh_token"),
                "expires_at": time.time() + float(reply["expires_in"]), "scope": str(reply.get("scope", ""))}
    except (KeyError, TypeError, ValueError):
        raise Problem("Google sent an answer the board didn't understand.") from None


def _access_token(renew: bool = False) -> str:
    with db.tx(write=False) as conn:
        app, tokens = _load(conn, APP), _load(conn, TOKENS)
    if not tokens:
        raise SignedOut
    if renew or tokens["expires_at"] < time.time() + 120:
        try:
            fresh = _request_tokens(app, {"grant_type": "refresh_token", "refresh_token": tokens["refresh"]})
        except SignedOut as ended:
            with db.tx() as conn:
                _forget(conn, TOKENS)
                save_setting(conn, STATUS, json.dumps({**_load(conn, STATUS), "problem": str(ended)}))
            raise
        tokens = {**fresh, "refresh": fresh["refresh"] or tokens["refresh"]}
        with db.tx() as conn:
            save_setting(conn, TOKENS, json.dumps(tokens))
    return tokens["access"]


def _call(method: str, path: str, params: dict | None = None, body: dict | None = None) -> dict:
    def ask(token: str) -> httpx.Response:
        return _send(method, DATA + path, params=params, json=body, headers={"Authorization": f"Bearer {token}"})

    response = ask(_access_token())
    if response.status_code == 401:
        response = ask(_access_token(renew=True))
    if response.status_code < 300:
        return _json(response)
    reason = json.dumps(_json(response).get("error", ""))
    log.warning("Google answered %s", response.status_code)
    if response.status_code == 401:
        raise SignedOut
    if response.status_code in (404, 410):
        raise Gone
    if "accessNotConfigured" in reason or "SERVICE_DISABLED" in reason:
        raise Refused("The Google Calendar API is switched off in the Google project. Turn it on there, wait a few minutes, then check again.")
    if "ateLimitExceeded" in reason or "quotaExceeded" in reason:
        raise Problem("Google asked the board to slow down. Try again in a few minutes.")
    if response.status_code == 409:
        raise Refused("already there")
    if response.status_code == 403:
        raise Refused("Google doesn't allow changing that from here. Use Google Calendar instead.")
    raise Refused("Google didn't accept that. Nothing was changed.")


def _pages(path: str, params: dict) -> list[dict]:
    found, params = [], dict(params)
    for _ in range(MAX_PAGES):
        reply = _call("GET", path, params)
        items = reply.get("items", [])
        if not isinstance(items, list):
            raise Problem("Google sent an answer the board didn't understand.")
        found += items
        if not reply.get("nextPageToken"):
            return found
        params["pageToken"] = reply["nextPageToken"]
    raise Problem("There is too much on that Google calendar for the board to bring in.")


def _at(calendar: str, event: str | None = None) -> str:
    path = f"calendars/{quote(calendar, safe='')}/events"
    return f"{path}/{quote(event, safe='')}" if event else path


# ---------- Bringing events in ----------

def _window(day: date) -> tuple[date, date]:
    """The dates kept on the board: all of this year, and more on either side."""
    return min(date(day.year, 1, 1), day - timedelta(days=92)) - timedelta(days=7), date(day.year + 1, 12, 31) + timedelta(days=7)


def _download(calendar: str, first: date, last: date) -> list[dict]:
    items = _pages(_at(calendar), {
        "singleEvents": "true", "maxResults": 2500, "timeMin": f"{first}T00:00:00Z", "timeMax": f"{last}T00:00:00Z",
        "fields": f"nextPageToken,items({FIELDS})"})
    return [e for e in items if _showable(e)]


def _showable(event: dict) -> bool:
    # Where someone works that day isn't an event.
    return event.get("status") != "cancelled" and event.get("eventType") != "workingLocation" and bool(event.get("start") and event.get("end"))


def _put(conn, calendar: str, event: dict) -> None:
    def day(when: dict) -> str:
        if "date" in when:
            return when["date"]
        return datetime.fromisoformat(when["dateTime"]).astimezone(ZoneInfo("UTC")).date().isoformat()

    conn.execute(
        "INSERT INTO google_events (calendar, event, first, last, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT (calendar, event) DO "
        "UPDATE SET first = excluded.first, last = excluded.last, data = excluded.data WHERE data <> excluded.data",
        [calendar, event["id"], day(event["start"]), day(event["end"]), json.dumps(event, sort_keys=True)])


def _store(conn, calendar: str, events: list[dict]) -> None:
    keep = {e["id"] for e in events}
    old = {r["event"] for r in conn.execute("SELECT event FROM google_events WHERE calendar = ?", [calendar])}
    conn.executemany("DELETE FROM google_events WHERE calendar = ? AND event = ?", [[calendar, e] for e in old - keep])
    for event in events:
        _put(conn, calendar, event)


def _check() -> bool:
    """Bring in everything as it is at Google now. True if something is different. Problems are kept for the board to show."""
    with db.tx(write=False) as conn:
        first, last = _window(today(conn))
        hidden = {r["id"] for r in conn.execute("SELECT id FROM google_calendars WHERE NOT shown")}
        known = {r["id"] for r in conn.execute("SELECT id FROM google_calendars")}
    stamp = utcnow().isoformat()
    try:
        calendars = [c for c in _pages("users/me/calendarList", {"maxResults": 250}) if c.get("accessRole") != "freeBusyReader"]
        # A new calendar starts out as it is in Google Calendar: shown if it's ticked there.
        shown = {c["id"] for c in calendars if (c["id"] not in hidden if c["id"] in known else c.get("selected") or c.get("primary"))}
        found = {}
        for c in calendars:
            if c["id"] in shown:
                try:
                    found[c["id"]] = _download(c["id"], first, last)
                except Gone:
                    found[c["id"]] = []
        with db.tx() as conn:
            before = conn.total_changes
            for c in calendars:
                name = c.get("summaryOverride") or c.get("summary") or c["id"]
                if c.get("primary") and "@" in name:  # hers is named after her address
                    name = "My calendar"
                values = [name, c.get("backgroundColor"),
                          c.get("accessRole") in ("owner", "writer"), bool(c.get("primary")), c["id"] in shown]
                conn.execute(
                    "INSERT INTO google_calendars (id, name, color, editable, main, shown) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO "
                    "UPDATE SET name = excluded.name, color = excluded.color, editable = excluded.editable, main = excluded.main "
                    "WHERE (name, color, editable, main) IS NOT (excluded.name, excluded.color, excluded.editable, excluded.main)",
                    [c["id"], *values])
            for gone in known - {c["id"] for c in calendars}:
                conn.execute("DELETE FROM google_calendars WHERE id = ?", [gone])
            conn.execute("DELETE FROM google_events WHERE calendar NOT IN (SELECT id FROM google_calendars WHERE shown)")
            for calendar, events in found.items():
                _store(conn, calendar, events)
            changed = conn.total_changes > before
            save_setting(conn, STATUS, json.dumps({"last_check": stamp, "last_success": stamp, "problem": None}))
        return changed
    except (KeyError, TypeError, ValueError, AttributeError):
        problem = "Google sent an answer the board didn't understand."
    except Problem as found_problem:
        problem = str(found_problem)
    with db.tx() as conn:
        save_setting(conn, STATUS, json.dumps({**_load(conn, STATUS), "last_check": stamp, "problem": problem}))
    return True


def _again(calendar: str) -> list[dict] | None:
    """One calendar after a change to it, or None if that can wait for the next check."""
    with db.tx(write=False) as conn:
        window = _window(today(conn))
    try:
        return _download(calendar, *window)
    except Problem:
        return None


# ---------- Google's events and repeats, in the board's terms ----------

def _plain(text: str) -> str:
    """Google keeps notes as a web page; the board shows words."""
    text = text.replace("\r\n", "\n")
    if not re.search(r"<[a-zA-Z/][^>]*>|&[#\w]+;", text):
        return text
    text = re.sub(r"(?i)<br\s*/?>|</(p|div|li|ul|ol|h\d)>", "\n", re.sub(r"(?i)<li[^>]*>", "• ", text))
    return re.sub(r"\n{3,}", "\n\n", html.unescape(re.sub(r"<[a-zA-Z/][^>]*>", "", text)).replace("\xa0", " ")).strip()


def _times(event: dict, zone: ZoneInfo) -> dict:
    if "date" in event["start"]:
        start = datetime.fromisoformat(event["start"]["date"])
        # Google's end is the day after the last one.
        end = max(start, datetime.fromisoformat(event["end"]["date"]) - timedelta(days=1))
        return {"all_day": True, "start": start, "end": end}
    start, end = (datetime.fromisoformat(event[k]["dateTime"]).astimezone(zone).replace(tzinfo=None, second=0, microsecond=0) for k in ("start", "end"))
    return {"all_day": False, "start": start, "end": max(start, end)}  # clocks going back can put the end first


def _shape(event: dict, zone: ZoneInfo) -> dict:
    title = (event.get("summary") or "").strip() or ("Busy" if event.get("visibility") == "private" else "(No title)")
    return {"title": title[:200], "notes": _plain(event.get("description") or "")[:20_000],
            "location": " ".join((event.get("location") or "").splitlines())[:20_000], **_times(event, zone)}


def _why_not(event: dict, editable: bool) -> str | None:
    """Why this event can only be looked at here, if so."""
    guests = event.get("attendeesOmitted") or [a for a in event.get("attendees", []) if not a.get("self") and not a.get("resource")]
    if not editable:
        return "This calendar can only be looked at."
    if guests:
        return "Other people are invited to this one, so change it in Google Calendar, where you can choose whether to tell them."
    if event.get("locked") or event.get("eventType", "default") != "default" or event.get("organizer", {}).get("self") is False:
        return "Google made this one or it came from someone else, so it can only be changed in Google Calendar."
    return None


def calendar_items(conn, first: date, last: date) -> list[dict]:
    zone, items = _zone(conn), []
    # A day of room on each side, for the time zone.
    for row in conn.execute(
            "SELECT e.*, c.name, c.color, c.editable FROM google_events e JOIN google_calendars c ON c.id = e.calendar "
            "WHERE c.shown AND e.first <= ? AND e.last >= ?", [(last + timedelta(days=1)).isoformat(), (first - timedelta(days=1)).isoformat()]):
        event = json.loads(row["data"])
        shape = _shape(event, zone)
        if shape["start"].date() > last or shape["end"].date() < first:
            continue
        items.append({
            **shape, "start": shape["start"].isoformat(), "end": shape["end"].isoformat(), "type": "event",
            "id": -row["id"], "occurrence": f"google {row['event']}",  # never the same as one of the board's own
            "repeats": "recurringEventId" in event, "color": row["color"], "remind": None,
            "google": {"id": row["id"], "calendar": row["name"], "read_only": _why_not(event, bool(row["editable"]))}})
    return items


def _read_rule(lines: list[str], start: datetime, zone: ZoneInfo) -> Recurrence | None:
    """Google's repeat as one the board can show and change, or None if it is a fancier one."""
    rules = [line for line in lines if line.upper().startswith("RRULE")]
    if len(rules) != 1 or any(line.upper().startswith(("RDATE", "EXRULE")) for line in lines):
        return None
    try:
        parts = dict(p.split("=", 1) for p in rules[0].split(":", 1)[1].upper().split(";") if p)
        freq, interval = parts.pop("FREQ").lower(), int(parts.pop("INTERVAL", 1))
        week = parts.pop("WKST", "MO")
        weekdays = [DAYS.index(d) for d in parts.pop("BYDAY", "").split(",") if d]
        if weekdays and freq != "weekly" or week != "MO" and freq == "weekly" and interval > 1 and len(weekdays) > 1:
            return None
        if freq in ("monthly", "yearly") and int(parts.pop("BYMONTHDAY", start.day)) != start.day:
            return None
        if freq == "yearly" and int(parts.pop("BYMONTH", start.month)) != start.month:
            return None
        until, count = parts.pop("UNTIL", None), parts.pop("COUNT", None)
        if parts:
            return None
        if until:
            until = datetime.fromisoformat(until)
            until = (until.astimezone(zone) if until.tzinfo else until).date()
        return Recurrence(freq=freq, interval=interval, weekdays=_weekdays(freq, weekdays, start), until=until, count=count)
    except (KeyError, IndexError, ValueError):
        return None


def _weekdays(freq: str, weekdays: list[int], start: datetime) -> list[int]:
    return sorted({*weekdays, start.weekday()}) if freq == "weekly" else []


def _write_rule(event: EventIn, zone: ZoneInfo) -> str:
    r = event.recurrence
    parts = [f"FREQ={r.freq.upper()}"]
    if r.interval > 1:
        parts.append(f"INTERVAL={r.interval}")
    if r.freq == "weekly":
        parts.append("BYDAY=" + ",".join(DAYS[d] for d in _weekdays(r.freq, r.weekdays, event.start)))
    if r.until and event.all_day:
        parts.append(f"UNTIL={r.until:%Y%m%d}")
    elif r.until:
        end = datetime(r.until.year, r.until.month, r.until.day, 23, 59, 59, tzinfo=zone).astimezone(ZoneInfo("UTC"))
        parts.append(f"UNTIL={end:%Y%m%dT%H%M%SZ}")
    if r.count:
        parts.append(f"COUNT={r.count}")
    return "RRULE:" + ";".join(parts)


def _write_times(all_day: bool, start: datetime, end: datetime, zone: ZoneInfo) -> dict:
    # The kind of time that isn't used is cleared, or a change from one to the other would leave both.
    if all_day:
        return {k: {"date": d.date().isoformat(), "dateTime": None, "timeZone": None} for k, d in (("start", start), ("end", end + timedelta(days=1)))}
    return {k: {"dateTime": d.isoformat(timespec="seconds"), "timeZone": zone.key, "date": None} for k, d in (("start", start), ("end", end))}


# ---------- Signing in ----------

def _status(conn) -> dict:
    status = _load(conn, STATUS)
    first, last = _window(today(conn))
    return {
        "app_saved": bool(_load(conn, APP)), "connected": bool(_load(conn, TOKENS)),
        "last_success": status.get("last_success"), "problem": status.get("problem"),
        "first": first.isoformat(), "last": last.isoformat(),
        "calendars": [{"id": r["id"], "name": r["name"], "color": r["color"], "editable": bool(r["editable"]), "shown": bool(r["shown"])}
                      for r in conn.execute("SELECT * FROM google_calendars ORDER BY main DESC, editable DESC, name COLLATE NOCASE")]}


@router.get("")
def status():
    with db.tx(write=False) as conn:
        return _status(conn)


@router.post("/connect")
def connect(body: Connect):
    """Start signing in. The browser goes to the returned address, on Google's own site."""
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    with db.tx() as conn:
        if body.app:
            save_setting(conn, APP, json.dumps(body.app.model_dump()))
            _forget(conn, TOKENS)
        app = _load(conn, APP)
        if not app:
            raise HTTPException(422, "Enter the Client ID and Client secret first")
        save_setting(conn, SIGN_IN, json.dumps({"state": state, "verifier": verifier, "redirect_uri": body.redirect, "started": time.time()}))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return {"state": state, "url": f"{AUTHORIZE}?" + urlencode({
        "response_type": "code", "client_id": app["client_id"], "redirect_uri": body.redirect, "scope": " ".join(SCOPES),
        "access_type": "offline", "prompt": "consent",  # so Google gives lasting access every time, not only the first
        "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})}


@router.post("/finish")
def finish(body: Finish):
    """Google sent the browser back with a one-time code: swap it for access."""
    with db.tx(write=False) as conn:
        app, sign_in = _load(conn, APP), _load(conn, SIGN_IN)
    fresh = sign_in and 0 <= time.time() - sign_in["started"] < SIGN_IN_SECONDS
    if not app or not fresh or not hmac.compare_digest(sign_in["state"].encode(), body.state.encode()):
        raise HTTPException(422, "That sign-in has expired. Please sign in again.")
    try:
        tokens = _request_tokens(app, {"grant_type": "authorization_code", "code": body.code,
                                       "redirect_uri": sign_in["redirect_uri"], "code_verifier": sign_in["verifier"]})
    except SignedOut:
        raise HTTPException(422, "Google didn't accept that sign-in. Please sign in again.") from None
    except Problem as problem:
        raise HTTPException(problem.status, str(problem)) from None
    if not set(SCOPES) <= set(tokens["scope"].split()):
        raise HTTPException(422, "The board wasn't allowed to use the calendar. Sign in again and tick every box Google shows.")
    if not tokens["refresh"]:
        raise HTTPException(502, "Google didn't give lasting access. Please sign in again.")
    with db.tx() as conn:
        _forget(conn, SIGN_IN, STATUS)  # each sign-in works once
        save_setting(conn, TOKENS, json.dumps(tokens))
        return _status(conn)


@router.post("/check")
def check(body: Check):
    """Bring in what's new, if it's time to."""
    with db.tx(write=False) as conn:
        last = _load(conn, STATUS).get("last_check")
        due = last is None or abs(utcnow() - datetime.fromisoformat(last)) >= CHECK_EVERY
        if not _load(conn, TOKENS) or not body.now and (not due or "calendar" in hidden_tabs(conn)):
            return {"changed": False}
    return {"changed": _check()}


@router.put("/calendars")
def show_calendar(body: Shown):
    with db.tx(write=False) as conn:
        if not conn.execute("SELECT 1 FROM google_calendars WHERE id = ?", [body.id]).fetchone():
            raise HTTPException(404, "Calendar not found")
    try:
        with db.tx(write=False) as conn:
            window = _window(today(conn))
        events = _download(body.id, *window) if body.shown else []
    except Problem as problem:
        raise HTTPException(problem.status, str(problem)) from None
    with db.tx() as conn:
        conn.execute("UPDATE google_calendars SET shown = ? WHERE id = ?", [body.shown, body.id])
        _store(conn, body.id, events)
        return _status(conn)


@router.post("/disconnect")
def disconnect(body: Disconnect):
    """Forget the sign-in and every Google event, and cancel it at Google if Google can be reached."""
    with db.tx(write=False) as conn:
        tokens = _load(conn, TOKENS)
    cancelled = True
    if tokens:
        try:
            cancelled = _send("POST", OAUTH + "revoke", data={"token": tokens["refresh"]}).status_code < 300
        except Problem:
            cancelled = False
    with db.tx() as conn:
        _forget(conn, *(PRIVATE if body.forget_app else (TOKENS, SIGN_IN, STATUS)))
        for table in TABLES:
            conn.execute(f"DELETE FROM {table}")
    return {"cancelled_at_google": cancelled}


# ---------- Changing events ----------

def _find(event_id: int) -> tuple[str, dict, ZoneInfo]:
    with db.tx(write=False) as conn:
        row = conn.execute("SELECT e.*, c.editable FROM google_events e JOIN google_calendars c ON c.id = e.calendar WHERE e.id = ?", [event_id]).fetchone()
        if row is None:
            raise Gone
        event = json.loads(row["data"])
        if why := _why_not(event, bool(row["editable"])):
            raise Refused(why)
        return row["calendar"], event, _zone(conn)


def _settle(calendar: str, saved: dict | None = None, removed: str | None = None) -> None:
    """Google has the change. Show the calendar as it is there now, or at least that change."""
    events = _again(calendar)
    with db.tx() as conn:
        if events is not None:
            _store(conn, calendar, events)
        elif removed:
            conn.execute("DELETE FROM google_events WHERE calendar = ? AND (event = ? OR json_extract(data, '$.recurringEventId') = ?)", [calendar, removed, removed])
        elif saved and _showable(saved) and "recurrence" not in saved:
            _put(conn, calendar, saved)


def _plainly(work):
    """Turn a Problem into an answer the page can show."""
    try:
        return work()
    except Problem as problem:
        raise HTTPException(problem.status, str(problem)) from None


@router.post("/events", status_code=201)
def create_event(body: NewEvent):
    def work():
        with db.tx(write=False) as conn:
            zone = _zone(conn)
            row = conn.execute("SELECT * FROM google_calendars WHERE id = ?", [body.calendar]).fetchone()
        if not row or not row["editable"]:
            raise Refused("Choose a calendar you can add to.")
        times = _write_times(body.all_day, body.start, body.end, zone)
        event = {"id": body.key, "summary": body.title, "description": body.notes, "location": body.location,
                 **{k: {n: v for n, v in t.items() if v is not None} for k, t in times.items()}}
        if body.recurrence:
            event["recurrence"] = [_write_rule(body, zone)]
        try:
            saved = _call("POST", _at(body.calendar), {"fields": FIELDS}, event)
        except Refused as refused:
            if str(refused) != "already there":  # the first try got through after all
                raise
            saved = None
        _settle(body.calendar, saved)
        return {"ok": True}
    return _plainly(work)


@router.get("/events/{event_id}/series")
def get_series(event_id: int):
    """The repeating event that this date belongs to."""
    def work():
        calendar, event, zone = _find(event_id)
        whole = _call("GET", _at(calendar, event.get("recurringEventId", event["id"])), {"fields": FIELDS})
        shape = _shape(whole, zone)
        rule = _read_rule(whole.get("recurrence", []), shape["start"], zone)
        return {**shape, "id": event_id, "color": None, "remind": None, "recurrence": rule,
                "own_pattern": rule is None and bool(whole.get("recurrence"))}
    return _plainly(work)


@router.put("/events/{event_id}")
def change_event(event_id: int, body: Change):
    """Send Google only what is different, so nothing else about the event is touched."""
    def work():
        calendar, event, zone = _find(event_id)
        target = event
        if body.series:
            target = _call("GET", _at(calendar, event.get("recurringEventId", event["id"])), {"fields": FIELDS})
            if why := _why_not(target, True):
                raise Refused(why)
        old = _shape(target, zone)
        change = {google: getattr(body, ours) for ours, google in (("title", "summary"), ("notes", "description"), ("location", "location"))
                  if getattr(body, ours) != old[ours]}
        moved = (body.all_day, body.start, body.end) != (old["all_day"], old["start"], old["end"])
        if moved:
            change |= _write_times(body.all_day, body.start, body.end, zone)
        if body.series:
            lines = target.get("recurrence", [])
            rule = _read_rule(lines, old["start"], zone)
            if lines and rule is None:
                if (body.all_day, body.start.date()) != (old["all_day"], old["start"].date()):
                    raise Refused("This one repeats on its own pattern. Change its days in Google Calendar.")
            else:
                new = body.recurrence and body.recurrence.model_copy(update={"weekdays": _weekdays(body.recurrence.freq, body.recurrence.weekdays, body.start)})
                if new != rule or new and body.all_day != old["all_day"]:
                    others = [line for line in lines if not line.upper().startswith("RRULE")] if body.all_day == old["all_day"] else []
                    change["recurrence"] = [*others, _write_rule(body, zone)] if new else None
                    if new:  # Google wants a time zone to repeat in, which a single event may not have
                        change |= _write_times(body.all_day, body.start, body.end, zone)
        if change:
            _settle(calendar, _call("PATCH", _at(calendar, target["id"]), {"fields": FIELDS}, change))
        return {"ok": True}
    return _plainly(work)


@router.post("/events/{event_id}/move")
def move_event(event_id: int, body: Move):
    """Dragged to another time, on that one date. It stays as long as it was."""
    def work():
        calendar, event, zone = _find(event_id)
        old = _times(event, zone)
        start = datetime.combine(body.start, datetime.min.time()) if old["all_day"] else body.start
        if start != old["start"]:
            times = _write_times(old["all_day"], start, start + (old["end"] - old["start"]), zone)
            _settle(calendar, _call("PATCH", _at(calendar, event["id"]), {"fields": FIELDS}, times))
        return {"ok": True}
    return _plainly(work)


@router.delete("/events/{event_id}")
def delete_event(event_id: int, which: Literal["once", "series"] = "once"):
    def work():
        try:
            calendar, event, _ = _find(event_id)
            target = event.get("recurringEventId", event["id"]) if which == "series" else event["id"]
            _call("DELETE", _at(calendar, target))
        except Gone:
            return {"ok": True}  # already deleted, which is what was wanted
        _settle(calendar, removed=target)
        return {"ok": True}
    return _plainly(work)
