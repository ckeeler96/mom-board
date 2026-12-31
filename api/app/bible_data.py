"""The 66-book Protestant canon with chapter counts: 1,189 chapters."""
OLD_TESTAMENT = {
    "Genesis": 50, "Exodus": 40, "Leviticus": 27, "Numbers": 36, "Deuteronomy": 34,
    "Joshua": 24, "Judges": 21, "Ruth": 4, "1 Samuel": 31, "2 Samuel": 24,
    "1 Kings": 22, "2 Kings": 25, "1 Chronicles": 29, "2 Chronicles": 36, "Ezra": 10,
    "Nehemiah": 13, "Esther": 10, "Job": 42, "Psalms": 150, "Proverbs": 31,
    "Ecclesiastes": 12, "Song of Solomon": 8, "Isaiah": 66, "Jeremiah": 52, "Lamentations": 5,
    "Ezekiel": 48, "Daniel": 12, "Hosea": 14, "Joel": 3, "Amos": 9,
    "Obadiah": 1, "Jonah": 4, "Micah": 7, "Nahum": 3, "Habakkuk": 3,
    "Zephaniah": 3, "Haggai": 2, "Zechariah": 14, "Malachi": 4,
}
NEW_TESTAMENT = {
    "Matthew": 28, "Mark": 16, "Luke": 24, "John": 21, "Acts": 28,
    "Romans": 16, "1 Corinthians": 16, "2 Corinthians": 13, "Galatians": 6, "Ephesians": 6,
    "Philippians": 4, "Colossians": 4, "1 Thessalonians": 5, "2 Thessalonians": 3, "1 Timothy": 6,
    "2 Timothy": 4, "Titus": 3, "Philemon": 1, "Hebrews": 13, "James": 5,
    "1 Peter": 5, "2 Peter": 3, "1 John": 5, "2 John": 1, "3 John": 1,
    "Jude": 1, "Revelation": 22,
}
BOOKS = OLD_TESTAMENT | NEW_TESTAMENT


def chapters(books) -> list[tuple[str, int]]:
    return [(book, n) for book in books for n in range(1, BOOKS[book] + 1)]


def label(refs: list[tuple[str, int]]) -> str:
    """[("Genesis", 1), ("Genesis", 2), ("Matthew", 1)] -> "Genesis 1–2, Matthew 1"."""
    runs: list[list] = []
    for book, chapter in refs:
        if runs and runs[-1][0] == book and runs[-1][2] == chapter - 1:
            runs[-1][2] = chapter
        else:
            runs.append([book, chapter, chapter])
    return ", ".join(f"{b} {a}" if a == z else f"{b} {a}–{z}" for b, a, z in runs)
