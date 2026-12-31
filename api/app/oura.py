"""Sleep, readiness and activity from an Oura ring. Off until it's connected in Settings.

Data only comes in. Oura is sent the sign-in details it issued and the dates wanted, nothing else.
"""
import base64
import hashlib
import hmac
import json
import logging
import secrets
import threading
import time
from datetime import date, datetime, timedelta
from typing import Annotated
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import Field, StringConstraints

from . import db
from .common import Body, hidden_tabs, save_setting, setting, today, utcnow

AUTHORIZE = "https://cloud.ouraring.com/oauth/authorize"
OAUTH = "https://api.ouraring.com/oauth/"
DATA = "https://api.ouraring.com/v2/usercollection/"
HEADERS = {"User-Agent": "personal-dashboard/1.0"}  # Oura refuses requests without one

CHECK_EVERY = timedelta(hours=1)
FIRST_IMPORT = timedelta(days=30)
LOOK_BACK = timedelta(days=7)  # a ring can sync late, and scores get revised
SIGN_IN_SECONDS = 15 * 60
MAX_PAGES = 20

# Setting names. Backups leave these out; see backup.py.
APP, TOKENS, SIGN_IN, STATUS = PRIVATE = ("oura_app", "oura_tokens", "oura_sign_in", "oura_status")

router = APIRouter(prefix="/api/oura", tags=["oura"])
log = logging.getLogger("uvicorn.error")
_lock = threading.Lock()  # a refresh token works only once, so one conversation with Oura at a time

Credential = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200, pattern=r"^\S+$")]


class Problem(Exception):
    """Something to show on the board, in plain words."""


class SignedOut(Problem):
    def __init__(self):
        super().__init__("Oura ended the connection. Connect again to keep getting new numbers.")


class OuraApp(Body):
    client_id: Credential
    client_secret: Credential


class Connect(Body):
    port: int = Field(ge=1, le=65535, description="The port the board is open on")
    app: OuraApp | None = Field(None, description="Leave out to use the details already saved")


class Finish(Body):
    code: str = Field(min_length=1, max_length=2000)
    state: str = Field(min_length=1, max_length=200)


class Disconnect(Body):
    delete_days: bool = False


def _load(conn, key: str) -> dict:
    return json.loads(setting(conn, key) or "{}")


def _save(key: str, value: dict) -> None:
    with db.tx() as conn:
        save_setting(conn, key, json.dumps(value))


def _forget(conn, *keys: str) -> None:
    conn.executemany("DELETE FROM settings WHERE key = ?", [[k] for k in keys])


def _status(conn) -> dict:
    status = _load(conn, STATUS)
    return {
        "app_saved": bool(_load(conn, APP)),
        "connected": bool(_load(conn, TOKENS)),
        "last_success": status.get("last_success"),
        "problem": status.get("problem"),
        "days_saved": conn.execute("SELECT count(*) FROM oura_days").fetchone()[0],
    }


# ---------- Talking to Oura ----------

def _send(method: str, url: str, **kwargs) -> httpx.Response:
    try:
        response = httpx.request(method, url, timeout=15, **kwargs)
    except httpx.HTTPError as error:
        log.warning("Oura request failed: %s", type(error).__name__)
        raise Problem("Couldn't reach Oura. The board will keep trying.") from None
    if response.status_code == 429 or response.status_code >= 500:
        log.warning("Oura answered %s", response.status_code)
        raise Problem("Oura is having trouble right now. The board will keep trying.")
    return response


def _request_tokens(app: dict, grant: dict) -> dict:
    response = _send("POST", OAUTH + "token", headers=HEADERS, data={**grant, **app})
    if response.status_code != 200:
        try:
            reason = response.json().get("error")
        except (ValueError, AttributeError):
            reason = None
        log.warning("Oura refused the sign-in: %s", response.status_code)
        if reason in ("invalid_client", "unauthorized_client"):
            raise Problem("Oura didn't accept the Client ID or Client Secret. Start over and copy them again.")
        raise SignedOut
    try:
        reply = response.json()
        return {
            "access": str(reply["access_token"]),
            "refresh": reply.get("refresh_token"),
            "expires_at": time.time() + float(reply["expires_in"]),
        }
    except (ValueError, KeyError, TypeError):
        raise Problem("Oura sent an answer the board didn't understand.") from None


def _access_token(renew: bool = False) -> str:
    with db.tx(write=False) as conn:
        app, tokens = _load(conn, APP), _load(conn, TOKENS)
    if not tokens:
        raise SignedOut
    if renew or tokens["expires_at"] < time.time() + 300:
        if not tokens["refresh"]:
            raise SignedOut
        fresh = _request_tokens(app, {"grant_type": "refresh_token", "refresh_token": tokens["refresh"]})
        tokens = {**fresh, "refresh": fresh["refresh"] or tokens["refresh"]}
        _save(TOKENS, tokens)  # right away: the old refresh token no longer works
    return tokens["access"]


def _get(kind: str, params: dict) -> dict:
    def ask(token: str) -> httpx.Response:
        return _send("GET", DATA + kind, params=params, headers={**HEADERS, "Authorization": f"Bearer {token}"})

    response = ask(_access_token())
    if response.status_code == 401:
        response = ask(_access_token(renew=True))
    if response.status_code == 401:
        raise SignedOut
    if response.status_code == 403:
        raise Problem("Oura isn't sharing the data. Check that the Oura membership is active.")
    if response.status_code in (400, 422) and "fields" in params:
        return _get(kind, {k: v for k, v in params.items() if k != "fields"})
    try:
        reply = response.json()
        if response.status_code == 200 and isinstance(reply["data"], list):
            return reply
    except (ValueError, KeyError, TypeError):
        pass
    log.warning("Unexpected Oura answer for %s: %s", kind, response.status_code)
    raise Problem("Oura sent an answer the board didn't understand.")


def _records(kind: str, first: date, last: date, fields: str) -> list[dict]:
    # One extra day, in case Oura treats the end date as not included.
    params = {"start_date": first.isoformat(), "end_date": (last + timedelta(days=1)).isoformat(), "fields": fields}
    found = []
    for _ in range(MAX_PAGES):
        reply = _get(kind, params)
        found += reply["data"]
        if not reply.get("next_token"):
            break
        params["next_token"] = reply["next_token"]
    return found


def _download(first: date, last: date) -> dict[str, dict]:
    """Numbers by day. A number Oura doesn't have is simply missing."""
    days: dict[str, dict] = {}
    try:
        for kind, column in (("daily_sleep", "sleep"), ("daily_readiness", "readiness")):
            for r in _records(kind, first, last, "day,score"):
                days.setdefault(r["day"], {})[column] = r.get("score")
        for r in _records("daily_activity", first, last, "day,score,steps"):
            days.setdefault(r["day"], {}).update(activity=r.get("score"), steps=r.get("steps"))
        for r in _records("sleep", first, last, "day,type,total_sleep_duration"):
            if r.get("type") == "long_sleep":  # the night, not naps
                day = days.setdefault(r["day"], {})
                day["asleep_seconds"] = day.get("asleep_seconds", 0) + (r.get("total_sleep_duration") or 0)
    except (KeyError, TypeError, AttributeError):
        raise Problem("Oura sent an answer the board didn't understand.") from None
    return {d: v for d, v in days.items() if first.isoformat() <= d <= last.isoformat()}


def _check() -> None:
    """Bring in anything new. Problems are saved for Settings to show. Call with the lock held."""
    with db.tx(write=False) as conn:
        if not _load(conn, TOKENS):
            return
        status, last = _load(conn, STATUS), today(conn)
    now = utcnow()
    first = last - FIRST_IMPORT
    if status.get("last_success"):
        first = datetime.fromisoformat(status["last_success"]).date() - LOOK_BACK
    try:
        days = _download(first, last)
    except Problem as problem:
        _save(STATUS, {**status, "last_check": now.isoformat(), "problem": str(problem)})
        if isinstance(problem, SignedOut):
            with db.tx() as conn:
                _forget(conn, TOKENS)
        return
    with db.tx() as conn:
        for day, found in days.items():
            columns = [c for c, value in found.items() if value is not None]
            conn.execute("INSERT OR IGNORE INTO oura_days (day) VALUES (?)", [day])
            for column in columns:
                conn.execute(f"UPDATE oura_days SET {column} = ? WHERE day = ?", [found[column], day])
        stamp = now.isoformat()
        save_setting(conn, STATUS, json.dumps({"last_check": stamp, "last_success": stamp, "problem": None}))


def check_if_due() -> None:
    with _lock:
        with db.tx(write=False) as conn:
            if "oura" in hidden_tabs(conn):
                return  # the days missed are brought in once the tab is back
            last = _load(conn, STATUS).get("last_check")
        if last is None or abs(utcnow() - datetime.fromisoformat(last)) >= CHECK_EVERY:
            _check()


def keep_checking(stop: threading.Event) -> None:
    """Runs in the background, looking once a minute so a Mac that was asleep catches up quickly."""
    while not stop.wait(60):
        try:
            check_if_due()
        except Exception:
            log.exception("Checking Oura failed")


# ---------- For the board ----------

@router.get("")
def status():
    with db.tx(write=False) as conn:
        return _status(conn)


@router.get("/days")
def recent_days():
    """The last 30 days that have numbers, newest first."""
    with db.tx(write=False) as conn:
        first = today(conn) - FIRST_IMPORT + timedelta(days=1)
        return [dict(r) for r in conn.execute(
            "SELECT * FROM oura_days WHERE day >= ? ORDER BY day DESC", [first.isoformat()])]


@router.get("/days/{day}")
def get_day(day: date):
    with db.tx(write=False) as conn:
        row = conn.execute("SELECT * FROM oura_days WHERE day = ?", [day.isoformat()]).fetchone()
        state = _status(conn)
        return {"numbers": dict(row) if row else None, **{k: state[k] for k in ("connected", "problem", "days_saved")}}


def _redirect(port: int) -> str:
    # Oura sends the browser back here, so connecting only works on the Mac itself.
    return f"http://localhost:{port}/oura"


@router.post("/connect")
def connect(body: Connect):
    """Start signing in. The browser goes to the returned address, on Oura's own site."""
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    with _lock, db.tx() as conn:
        if body.app:
            save_setting(conn, APP, json.dumps(body.app.model_dump()))
            _forget(conn, TOKENS)
        app = _load(conn, APP)
        if not app:
            raise HTTPException(422, "Enter the Client ID and Client Secret first")
        save_setting(conn, SIGN_IN, json.dumps({
            "state": state, "verifier": verifier, "redirect_uri": _redirect(body.port), "started": time.time()}))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return {"url": f"{AUTHORIZE}?" + urlencode({
        "response_type": "code", "client_id": app["client_id"], "redirect_uri": _redirect(body.port),
        "scope": "daily", "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})}


@router.post("/finish")
def finish(body: Finish):
    """Oura sent the browser back with a one-time code: swap it for access and bring in the first days."""
    with _lock:
        with db.tx() as conn:
            app, sign_in = _load(conn, APP), _load(conn, SIGN_IN)
            fresh = sign_in and 0 <= time.time() - sign_in["started"] < SIGN_IN_SECONDS
            if not app or not fresh or not hmac.compare_digest(sign_in["state"].encode(), body.state.encode()):
                raise HTTPException(422, "That sign-in has expired. Please connect again.")
            _forget(conn, SIGN_IN)  # each sign-in works once
        try:
            tokens = _request_tokens(app, {
                "grant_type": "authorization_code", "code": body.code,
                "redirect_uri": sign_in["redirect_uri"], "code_verifier": sign_in["verifier"]})
        except SignedOut:
            raise HTTPException(422, "Oura didn't accept that sign-in. Please connect again.") from None
        except Problem as problem:
            raise HTTPException(502, str(problem)) from None
        with db.tx() as conn:
            save_setting(conn, TOKENS, json.dumps(tokens))
            _forget(conn, STATUS)
        _check()
    return status()


@router.post("/check")
def check_now():
    with _lock:
        _check()
    return status()


@router.post("/disconnect")
def disconnect(body: Disconnect):
    """Forget the sign-in, and cancel it at Oura if Oura can be reached."""
    cancelled = True
    with _lock:
        with db.tx(write=False) as conn:
            connected = bool(_load(conn, TOKENS))
        if connected:
            try:
                reply = _send("POST", OAUTH + "revoke", params={"access_token": _access_token()}, headers=HEADERS)
                cancelled = reply.status_code < 300
            except Problem:
                cancelled = False
        with db.tx() as conn:
            _forget(conn, *PRIVATE)
            if body.delete_days:
                conn.execute("DELETE FROM oura_days")
    return {"cancelled_at_oura": cancelled}
