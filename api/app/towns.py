"""Towns and US national parks to choose from, looked up without the internet.

towns.tsv.gz is made from GeoNames (geonames.org), licensed CC BY 4.0: parks first, then towns by size.
"""
import gzip
import re
import sqlite3
import tempfile
import unicodedata
from functools import cache
from pathlib import Path


def _plain(text: str) -> str:
    """Lower case without accents or punctuation, so "st louis" finds "St. Louis"."""
    text = unicodedata.normalize("NFKD", text.replace("-", " "))
    return " ".join(re.sub(r"[^\w\s]", "", "".join(c for c in text if not unicodedata.combining(c))).casefold().split())


def build(path: Path) -> None:
    """Puts the list in a small database, so searching it takes next to no memory. Done once, with the image.

    Each name is there from each of its words on ("st louis park", "louis park", "park"), which turns
    "has a word starting with" into a look at one stretch of the index."""
    conn = sqlite3.connect(path)
    conn.executescript("""
        PRAGMA journal_mode = OFF;
        CREATE TABLE towns (id INTEGER PRIMARY KEY, name TEXT, region TEXT, code TEXT, country TEXT, lat REAL, lon REAL, plain_region TEXT);
        CREATE TABLE names (part TEXT, whole INTEGER, town INTEGER, PRIMARY KEY (part, whole, town)) WITHOUT ROWID;
    """)
    with gzip.open(Path(__file__).with_name("towns.tsv.gz"), "rt", encoding="utf-8") as file:
        for number, line in enumerate(file):
            name, other, region, code, country, lat, lon = line.rstrip("\n").split("\t")
            conn.execute("INSERT INTO towns VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                         [number, name, region, code, country, float(lat), float(lon), _plain(region)])
            # "Zion" alone means the park first, then the town in Illinois.
            for full in {_plain(name), _plain(other), _plain(name.partition(" National Park")[0])} - {""}:
                words = full.split()
                conn.executemany("INSERT OR IGNORE INTO names VALUES (?, ?, ?)",
                                 [(" ".join(words[i:]), i == 0, number) for i in range(len(words))])
    conn.commit()
    conn.close()


@cache
def _file() -> Path:
    made = Path(__file__).with_name("towns.db")
    if not made.exists():  # running outside the image, as the tests do
        made = Path(tempfile.mkdtemp()) / "towns.db"
        build(made)
    return made


def _find(name: str, region: str) -> list[dict]:
    """The whole name first, then names starting with it, then names with a later word starting with it."""
    conn = sqlite3.connect(f"file:{_file()}?mode=ro&immutable=1", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in conn.execute(
            """SELECT t.name, t.region, t.country, t.lat, t.lon FROM (
                 SELECT town, MIN(CASE WHEN whole AND part = :name THEN 0 WHEN whole THEN 1 ELSE 2 END) AS rank
                 FROM names WHERE part >= :name AND part < :name || char(1114111) GROUP BY town
               ) JOIN towns t ON t.id = town
               WHERE :region = '' OR lower(t.code) = :region OR substr(t.plain_region, 1, length(:region)) = :region
               ORDER BY rank, t.id LIMIT 10""", {"name": name, "region": region})]
    finally:
        conn.close()


def search(text: str) -> list[dict]:
    """Up to 10 matches, larger towns first. Understands "Springfield, MO" and "springfield missouri"."""
    name, _, region = (_plain(part) for part in text.partition(","))
    if len(name) < 2:
        return []
    found = _find(name, region)
    words = name.split()
    for split in range(len(words) - 1, 0, -1):
        if found or region:
            break
        found = _find(" ".join(words[:split]), " ".join(words[split:]))
    return found


if __name__ == "__main__":
    build(Path(__file__).with_name("towns.db"))
