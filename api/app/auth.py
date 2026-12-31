"""One shared password, exchanged for a session cookie."""
import hashlib
import hmac
import os
import secrets
import time

from fastapi import APIRouter, Cookie, HTTPException, Response

from . import db
from .common import Body, save_setting, setting

COOKIE = "board_session"
SESSION_SECONDS = 90 * 24 * 3600
MAX_FAILURES, FAILURE_WINDOW = 10, 15 * 60

router = APIRouter(tags=["login"])
_failures: list[float] = []


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _password() -> bytes:
    return os.environ.get("APP_PASSWORD", "").encode()


def _scrypt(salt: str) -> str:
    return hashlib.scrypt(_password(), salt=salt.encode(), n=2**14, r=8, p=1).hex()


def init() -> None:
    """Check the password is usable, and sign everyone out if it was changed."""
    if len(_password()) < 8:
        raise SystemExit("APP_PASSWORD must be at least 8 characters. Set it in the .env file.")
    with db.tx() as conn:
        salt, _, saved = (setting(conn, "password_check") or "").partition(":")
        if not saved or not hmac.compare_digest(saved, _scrypt(salt)):
            conn.execute("DELETE FROM sessions")
            salt = secrets.token_hex(16)
            save_setting(conn, "password_check", f"{salt}:{_scrypt(salt)}")


def require_login(board_session: str | None = Cookie(None, include_in_schema=False)) -> None:
    if board_session:
        with db.tx(write=False) as conn:
            row = conn.execute(
                "SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?",
                [_digest(board_session), time.time()],
            ).fetchone()
        if row:
            return
    raise HTTPException(401, "Please log in")


class Login(Body):
    password: str


@router.post("/api/login", status_code=204)
def login(body: Login, response: Response):
    now = time.time()
    # Counted for all devices together: Docker Desktop hides who is connecting.
    _failures[:] = [t for t in _failures if t > now - FAILURE_WINDOW]
    if len(_failures) >= MAX_FAILURES:
        raise HTTPException(429, "Too many wrong passwords. Try again in 15 minutes.")
    if not hmac.compare_digest(body.password.encode(), _password()):
        _failures.append(now)
        raise HTTPException(401, "Wrong password")
    _failures.clear()
    token = secrets.token_urlsafe(32)
    with db.tx() as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at <= ?", [now])
        conn.execute("INSERT INTO sessions VALUES (?, ?)", [_digest(token), now + SESSION_SECONDS])
    # Not marked Secure: the app is served over plain http on the home network.
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, samesite="strict")


@router.post("/api/logout", status_code=204)
def logout(response: Response, board_session: str | None = Cookie(None, include_in_schema=False)):
    if board_session:
        with db.tx() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", [_digest(board_session)])
    response.delete_cookie(COOKIE)
