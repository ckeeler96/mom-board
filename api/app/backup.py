"""Download a backup, or restore one with:  python -m app.backup < mom-board-backup.db"""
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from . import db, google, oura
from .common import today

router = APIRouter(prefix="/api", tags=["backup"])


def _temp_file(directory: Path | None = None) -> Path:
    handle, name = tempfile.mkstemp(suffix=".db", dir=directory)
    os.close(handle)
    return Path(name)


@router.get("/backup", response_class=FileResponse)
def download_backup():
    """A complete copy of the data. Login details are left out."""
    file = _temp_file()
    try:
        source, copy = db.connect(), db.connect(file)
        try:
            source.backup(copy)
            copy.execute("DELETE FROM sessions")
            copy.execute("DELETE FROM undo")
            copy.executemany("DELETE FROM settings WHERE key = ?", [[k] for k in ("password_check", *oura.PRIVATE, *google.PRIVATE)])
            for table in google.TABLES:  # Google has these, and brings them back
                copy.execute(f"DELETE FROM {table}")
            copy.commit()
            copy.execute("VACUUM")
            day = today(copy)
        finally:
            source.close()
            copy.close()
    except BaseException:
        file.unlink()
        raise
    return FileResponse(
        file, filename=f"mom-board-{day}.db", media_type="application/vnd.sqlite3",
        background=BackgroundTask(file.unlink),
    )


def restore(data: bytes) -> None:
    """Replace the current data, only after checking the backup is sound. The app must be stopped."""
    file = _temp_file(db.path().parent)
    try:
        file.write_bytes(data)
        conn = db.connect(file)
        try:
            sound = conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            conn.execute("SELECT 1 FROM bible_plans")
        finally:
            conn.close()
        if not sound or not 1 <= version <= len(db.MIGRATIONS):
            raise ValueError("damaged, or from a newer version of the app")
        file.replace(db.path())
    except (sqlite3.Error, ValueError) as error:
        raise SystemExit(f"Nothing was changed: that is not a usable backup ({error})")
    finally:
        file.unlink(missing_ok=True)


if __name__ == "__main__":
    restore(sys.stdin.buffer.read())
    print("Backup restored.")
