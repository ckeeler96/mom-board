"""Dividing a reading list over days so that each day takes about the same time.

Chapters stay whole and in order. Among all the ways to split them, `balance` finds the one whose days
are closest to the average length (the smallest total of squared differences).
"""
from bisect import bisect_left, bisect_right
from itertools import accumulate

INFINITY = float("inf")


def evenly(count: int, days: int) -> list[int]:
    """Day numbers for fewer items than days: one at a time, the first on the first day, the last on the last."""
    if count == 1:
        return [0]
    return [i * (days - 1) // (count - 1) for i in range(count)]


def balance(lengths: list[int], days: int, already: list[int] | None = None) -> list[int]:
    """The day number for each item. `already` is reading that a day holds in any case.

    Every day gets something, except that a day with reading of its own may be left as it is
    when there are fewer items than days."""
    count = len(lengths)
    if not count:
        return []
    already = already or [0] * days
    if count <= days:
        return evenly(count, days)
    margin = max(40, 3 * count // days)
    while True:
        result = _best_split(lengths, days, already, margin)
        if result:
            return result
        margin *= 2


def _best_split(lengths: list[int], days: int, already: list[int], margin: int) -> list[int] | None:
    """Looks only near the average pace. Returns None if the best answer might lie outside that."""
    count = len(lengths)
    total = [0, *accumulate(lengths)]  # total[j]: length of the first j items
    target = (total[-1] + sum(already)) / days
    # How far a day may stray from its share. No limit once the whole list is searched, so there is always an answer.
    slack = INFINITY if margin >= count else max(lengths) * margin / 20
    costs, came_from, held = {0: 0.0}, [], 0
    limits = []
    for day in range(days):
        held += already[day]
        # Leave at least one item for each day before and after.
        least, most = day + 1, count - (days - day - 1)
        middle = min(max(bisect_left(total, target * (day + 1) - held), least), most)
        low, high = max(least, middle - margin), min(most, middle + margin)
        limits.append((low if low > least else None, high if high < most else None))
        room = target - already[day]
        best: dict[int, float] = {}
        source: dict[int, int] = {}
        for start, cost in costs.items():
            # Only ends that give the day a sensible length, plus the single next item.
            first = max(start + 1, low, bisect_left(total, total[start] + room - slack))
            last = min(high, max(start + 1, bisect_right(total, total[start] + room + slack)))
            for end in range(first, last + 1):
                new = cost + (total[end] - total[start] - room) ** 2
                if new < best.get(end, INFINITY):
                    best[end], source[end] = new, start
        if not best:
            return None
        costs = best
        came_from.append(source)
    if count not in costs:
        return None
    result, end = [0] * count, count
    for day in range(days - 1, -1, -1):
        if end in limits[day]:
            return None  # touching the edge of the search: widen it
        start = came_from[day][end]
        result[start:end] = [day] * (end - start)
        end = start
    return result
