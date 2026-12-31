"""Runs the board's own server code inside the iPad app, where there is no network socket and no second thread.

- Requests come from the page through engine.js instead of over http.
- Work the server would do in the background is queued in `jobs`, and engine.js runs it.
- Looking something up on the internet stops the work, lets engine.js fetch it, then does the work again with the answer.
"""
import asyncio
import functools
import os
import sys
import threading
import traceback
import types
from json import dumps

os.environ.update(DATA_DIR="/data", LIVE_FLIGHTS="false")  # adsb.lol doesn't answer web pages, only servers

# anyio offers to run work in a second Python, which browsers don't have. Nothing here uses it.
sys.modules["concurrent.interpreters"] = types.SimpleNamespace(ExecutionFailed=RuntimeError, create=None)

import anyio.to_thread
import httpx

from app import auth, backup, db, google, library, main, weather


class NeedsInternet(BaseException):
    """Not an Exception, so nothing on the way mistakes it for a failed lookup."""


jobs: list[tuple] = []
_answers: dict[int, dict[str, object]] = {}  # per piece of work, until it is finished
_current: dict = {}
_asked: list[str] = []


class _Job:
    def __init__(self, target, args=(), daemon=None):
        self.work = (target, args)

    def start(self) -> None:
        jobs.append(self.work)


async def _here(function, *args, **_):
    return function(*args)


def _request(method: str, url: str, params=None, data=None, json=None, headers=None, **_) -> httpx.Response:
    request = httpx.Request(method, url, params=params, data=data, json=json, headers=headers)
    address = str(request.url)
    if method != "GET" or "authorization" in request.headers:  # only Google; engine.js checks
        # The same words again get the same answer, so doing the work again never sends a change twice.
        address = dumps({"method": method, "url": address, "body": request.content.decode(),
                         "headers": {k: v for k, v in request.headers.items() if k in ("authorization", "content-type")}})
    if address not in _current:
        _asked[:] = [address]
        raise NeedsInternet
    status, content = _current[address]
    if status == 0:
        # The server's code tells "no internet" from "that site is down" by this number.
        raise httpx.ConnectError("[Errno -2] offline" if content == "offline" else "no answer", request=request)
    return httpx.Response(status, content=content, request=request)


threading.Thread = _Job
anyio.to_thread.run_sync = _here
httpx.request = _request
httpx.get = functools.partial(_request, "GET")
library.SEARCH_GAP = 0  # engine.js keeps the pause between searches
main.app.dependency_overrides[auth.require_login] = lambda: None  # the iPad's own passcode keeps it private
_LOCKS = {weather._fetch: weather._lock, library._work: library._working}


def answer(work: int, address: str, status: int, content) -> None:
    _answers.setdefault(work, {})[address] = (status, content if isinstance(content, str) else content.to_bytes())


def _use(work: int) -> None:
    global _current
    _current = _answers.setdefault(work, {})
    _asked.clear()


def _needs() -> str | None:
    return _asked[0] if _asked else None


async def handle(work: int, method: str, path: str, body):
    """(status, headers, content), or the address to look up first."""
    _use(work)
    path, _, query = path.partition("?")
    sent: list[dict] = []

    heard = False

    async def receive():
        nonlocal heard
        if heard:
            await asyncio.Future()  # the page never hangs up; whoever is listening for that gets cancelled
        heard = True
        return {"type": "http.request", "body": body.to_bytes() if body is not None else b""}

    async def send(message):
        sent.append(message)

    try:
        await main.app({
            "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "scheme": "http", "root_path": "",
            "path": path, "raw_path": path.encode(), "query_string": query.encode(), "server": ("board", 80), "client": ("board", 1),
            "headers": [(b"host", b"board"), (b"content-type", b"application/json")],
        }, receive, send)
    except NeedsInternet:
        return _needs()
    except Exception:
        traceback.print_exc()
        sent = [{"status": 500, "headers": []}, {"body": b'{"detail": "Something went wrong. Please try again."}'}]
    _answers.pop(work, None)
    headers = {k.decode(): v.decode() for k, v in sent[0]["headers"] if k != b"content-length"}
    return sent[0]["status"], dumps(headers), b"".join(m.get("body", b"") for m in sent[1:])


def run(work: int, job) -> str | None:
    """Do a background job. Gives the address to look up if it can't be finished yet."""
    target, args = job
    _use(work)
    try:
        target(*args)
    except NeedsInternet:
        _LOCKS[target].acquire(blocking=False)  # let go of on the way out, but the job isn't over
        return _needs()
    except Exception:
        traceback.print_exc()
    _answers.pop(work, None)
    return None


def restore(data) -> str | None:
    """Replace everything with a saved copy. Gives the reason if it can't."""
    with db.tx(write=False) as conn:  # copies leave it out, and this iPad is still signed in
        signed_in = {k: google.setting(conn, k) for k in google.PRIVATE if k != google.STATUS}
    try:
        backup.restore(data.to_bytes())
    except SystemExit as error:
        return str(error)
    main.prepare()
    with db.tx() as conn:
        for key, value in signed_in.items():
            if value:
                google.save_setting(conn, key, value)
    return None


os.makedirs("/data", exist_ok=True)
