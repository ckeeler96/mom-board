"""SQLite storage. Each entry in MIGRATIONS runs once, in order; never edit a released one."""
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

KEEP_COPIES = 5  # made before updates
MIGRATIONS = [
    """
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, expires_at REAL NOT NULL);

    CREATE TABLE events (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL, notes TEXT NOT NULL, location TEXT NOT NULL, color TEXT,
        all_day INTEGER NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
        recurrence TEXT
    );
    CREATE TABLE event_exceptions (
        event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        occurrence TEXT NOT NULL,
        override TEXT,
        PRIMARY KEY (event_id, occurrence)
    );

    CREATE TABLE bible_plans (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('year', 'book')),
        reading_order TEXT,
        start_date TEXT NOT NULL,
        end_date TEXT,
        archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE bible_readings (
        id INTEGER PRIMARY KEY,
        plan_id INTEGER NOT NULL REFERENCES bible_plans(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        day TEXT,
        book TEXT NOT NULL, chapter INTEGER NOT NULL,
        read_on TEXT,
        UNIQUE (plan_id, seq)
    );
    CREATE INDEX bible_readings_day ON bible_readings(day);
    CREATE TABLE bible_notes (
        id INTEGER PRIMARY KEY,
        book TEXT NOT NULL, chapter INTEGER,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );

    CREATE TABLE trips (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL, notes TEXT NOT NULL,
        start_date TEXT NOT NULL, end_date TEXT NOT NULL
    );
    CREATE TABLE flights (
        id INTEGER PRIMARY KEY,
        trip_id INTEGER REFERENCES trips(id) ON DELETE CASCADE,
        flight_number TEXT, callsign TEXT,
        origin TEXT NOT NULL, destination TEXT NOT NULL,
        departs_local TEXT NOT NULL, arrives_local TEXT NOT NULL,
        notes TEXT NOT NULL
    );
    CREATE TABLE places (
        id INTEGER PRIMARY KEY,
        trip_id INTEGER REFERENCES trips(id) ON DELETE CASCADE,
        name TEXT NOT NULL, country TEXT NOT NULL,
        lat REAL NOT NULL, lon REAL NOT NULL,
        status TEXT CHECK (status IN ('been', 'planned')),
        CHECK (trip_id IS NOT NULL OR status IS NOT NULL)
    );
    """,
    """
    CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
    CREATE TABLE grocery_items (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE, quantity TEXT NOT NULL, section TEXT NOT NULL,
        store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
        checked_at TEXT
    );
    CREATE TABLE grocery_known (
        name TEXT PRIMARY KEY COLLATE NOCASE,
        section TEXT NOT NULL,
        store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL
    );
    CREATE TABLE meals (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        serves INTEGER NOT NULL,
        steps TEXT NOT NULL, notes TEXT NOT NULL
    );
    CREATE TABLE meal_ingredients (
        meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        name TEXT NOT NULL, quantity TEXT NOT NULL,
        PRIMARY KEY (meal_id, seq)
    );
    CREATE TABLE meal_plan (
        id INTEGER PRIMARY KEY,
        day TEXT NOT NULL,
        slot TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner', 'snack')),
        meal_id INTEGER REFERENCES meals(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        eating_out INTEGER NOT NULL,
        people INTEGER NOT NULL,
        guests TEXT NOT NULL,
        shopped INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX meal_plan_day ON meal_plan(day);
    """,
    """
    CREATE TABLE habits (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('habit', 'vitamin')),
        weekdays TEXT NOT NULL
    );
    CREATE TABLE habit_log (
        habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        PRIMARY KEY (habit_id, day)
    );
    CREATE TABLE days (
        day TEXT PRIMARY KEY,
        water INTEGER NOT NULL, mood INTEGER, energy INTEGER,
        note TEXT NOT NULL
    );
    CREATE TABLE todos (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL, notes TEXT NOT NULL,
        due TEXT, done_on TEXT
    );
    """,
    """
    CREATE TABLE oura_days (
        day TEXT PRIMARY KEY,
        sleep INTEGER, asleep_seconds INTEGER, readiness INTEGER, activity INTEGER, steps INTEGER
    );
    """,
    """
    ALTER TABLE habits ADD COLUMN dose TEXT NOT NULL DEFAULT '';
    ALTER TABLE habits ADD COLUMN times INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE habit_log ADD COLUMN taken INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE habit_log ADD COLUMN times INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE habit_log ADD COLUMN dose TEXT NOT NULL DEFAULT '';
    """,
    """
    CREATE TABLE drives (
        id INTEGER PRIMARY KEY,
        trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        first_day TEXT NOT NULL, last_day TEXT NOT NULL,
        stops TEXT NOT NULL,
        miles INTEGER,
        notes TEXT NOT NULL
    );
    """,
    """
    CREATE TABLE undo (token TEXT PRIMARY KEY, at REAL NOT NULL, steps TEXT NOT NULL);
    """,
    """
    ALTER TABLE bible_plans ADD COLUMN balanced INTEGER NOT NULL DEFAULT 0;
    """,
    """
    CREATE TABLE weather_places (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        region TEXT NOT NULL,
        country TEXT NOT NULL,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        seq INTEGER NOT NULL
    );
    """,
    """
    CREATE TABLE books (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('want', 'reading', 'finished')),
        finished_on TEXT,
        rating INTEGER CHECK (rating BETWEEN 1 AND 5),
        notes TEXT NOT NULL
    );
    CREATE TABLE book_goals (
        year INTEGER PRIMARY KEY,
        books INTEGER NOT NULL
    );
    """,
    """
    ALTER TABLE books ADD COLUMN work_key TEXT;
    ALTER TABLE books ADD COLUMN cover_id INTEGER;
    ALTER TABLE books ADD COLUMN lookup TEXT NOT NULL DEFAULT 'wanted';
    CREATE TABLE book_covers (
        book_id INTEGER PRIMARY KEY REFERENCES books (id) ON DELETE CASCADE,
        cover_id INTEGER NOT NULL,
        image TEXT NOT NULL
    );
    """,
    """
    ALTER TABLE events ADD COLUMN remind INTEGER;
    ALTER TABLE todos ADD COLUMN remind_at TEXT;
    CREATE TABLE reminder_answers (key TEXT PRIMARY KEY, until TEXT, at TEXT NOT NULL);

    CREATE TABLE focus_sessions (
        id INTEGER PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        day TEXT NOT NULL,
        title TEXT NOT NULL,
        minutes INTEGER NOT NULL
    );

    CREATE TABLE care_products (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        area TEXT NOT NULL CHECK (area IN ('skin', 'hair')),
        status TEXT NOT NULL CHECK (status IN ('using', 'want', 'finished')),
        opened_on TEXT,
        notes TEXT NOT NULL
    );
    CREATE TABLE care_steps (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        area TEXT NOT NULL CHECK (area IN ('skin', 'hair')),
        part TEXT NOT NULL CHECK (part IN ('morning', 'evening')),
        weekdays TEXT NOT NULL,
        position INTEGER NOT NULL,
        product_id INTEGER REFERENCES care_products (id) ON DELETE SET NULL
    );
    CREATE TABLE care_log (
        step_id INTEGER NOT NULL REFERENCES care_steps (id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        PRIMARY KEY (step_id, day)
    );
    """,
    """
    ALTER TABLE bible_plans ADD COLUMN picked TEXT;
    """,
    """
    CREATE TABLE projects (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        notes TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'finished')),
        due TEXT
    );
    ALTER TABLE todos ADD COLUMN project_id INTEGER REFERENCES projects (id) ON DELETE SET NULL;

    CREATE TABLE goals (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        area TEXT NOT NULL,
        why TEXT NOT NULL,
        due TEXT,
        target REAL, current REAL NOT NULL, unit TEXT NOT NULL,
        done_on TEXT
    );
    CREATE TABLE goal_steps (
        id INTEGER PRIMARY KEY,
        goal_id INTEGER NOT NULL REFERENCES goals (id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        done INTEGER NOT NULL
    );
    CREATE TABLE goal_photos (
        goal_id INTEGER PRIMARY KEY REFERENCES goals (id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        image TEXT NOT NULL
    );
    CREATE TABLE vision_boards (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE board_pins (
        id INTEGER PRIMARY KEY,
        vision_board_id INTEGER NOT NULL REFERENCES vision_boards (id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        image TEXT,
        position INTEGER NOT NULL
    );
    CREATE TABLE challenges (id INTEGER PRIMARY KEY, name TEXT NOT NULL, start TEXT NOT NULL, days INTEGER NOT NULL);
    CREATE TABLE challenge_tasks (
        id INTEGER PRIMARY KEY,
        challenge_id INTEGER NOT NULL REFERENCES challenges (id) ON DELETE CASCADE,
        name TEXT NOT NULL
    );
    CREATE TABLE challenge_log (
        task_id INTEGER NOT NULL REFERENCES challenge_tasks (id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        PRIMARY KEY (task_id, day)
    );
    """,
    """
    CREATE TABLE visited (code TEXT PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('been', 'planned', 'no')));
    """,
    """
    CREATE TABLE google_calendars (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT,
        editable INTEGER NOT NULL,
        main INTEGER NOT NULL,
        shown INTEGER NOT NULL
    );
    CREATE TABLE google_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        calendar TEXT NOT NULL,
        event TEXT NOT NULL,
        first TEXT NOT NULL,
        last TEXT NOT NULL,
        data TEXT NOT NULL,
        UNIQUE (calendar, event)
    );
    """,
]


def path() -> Path:
    return Path(os.environ.get("DATA_DIR", "/data")) / "mom-board.db"


def connect(file: Path | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(file or path(), timeout=10, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@contextmanager
def tx(write: bool = True):
    """One transaction: commits on success, rolls back on any error."""
    conn = connect()
    try:
        conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        try:
            yield conn
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        conn.execute("COMMIT")
    finally:
        conn.close()


def migrate() -> None:
    conn = connect()
    try:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > len(MIGRATIONS):
            raise SystemExit("This data was saved by a newer version of the app. Update the app first.")
        if 0 < version < len(MIGRATIONS):
            _keep_copy(conn, version)
        for number, sql in enumerate(MIGRATIONS[version:], start=version + 1):
            conn.executescript(f"BEGIN; {sql}; PRAGMA user_version = {number}; COMMIT;")
    finally:
        conn.close()


def _keep_copy(conn: sqlite3.Connection, version: int) -> None:
    """Before an update changes the database, save it as it was."""
    folder = path().parent / "before-updates"
    folder.mkdir(exist_ok=True)
    copy = sqlite3.connect(folder / f"mom-board-v{version}-{datetime.now():%Y-%m-%d-%H%M%S}.db")
    try:
        conn.backup(copy)
    finally:
        copy.close()
    for old in sorted(folder.glob("mom-board-v*.db"), key=lambda f: f.name.partition("-20")[2])[:-KEEP_COPIES]:
        old.unlink()


def insert(conn, table: str, values: dict) -> int:
    marks = ", ".join("?" * len(values))
    return conn.execute(
        f"INSERT INTO {table} ({', '.join(values)}) VALUES ({marks})", list(values.values())
    ).lastrowid


def update(conn, table: str, row_id: int, values: dict) -> None:
    sets = ", ".join(f"{k} = ?" for k in values)
    conn.execute(f"UPDATE {table} SET {sets} WHERE id = ?", [*values.values(), row_id])
