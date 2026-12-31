import random
from itertools import combinations

import pytest

from app.pacing import balance


def cost(lengths, result, already):
    days = list(already)
    for day, length in zip(result, lengths):
        days[day] += length
    target = sum(days) / len(days)
    return sum((d - target) ** 2 for d in days)


def every_split(lengths, days):
    for cuts in combinations(range(1, len(lengths)), days - 1):
        edges = (0, *cuts, len(lengths))
        yield [day for day in range(days) for _ in range(edges[day], edges[day + 1])]


@pytest.mark.parametrize("seed", range(300))
def test_no_split_is_better(seed):
    rng = random.Random(seed)
    count = rng.randint(2, 9)
    days = rng.randint(1, count - 1)
    lengths = [rng.choice([33, 100, 400, 800, 2400]) for _ in range(count)]
    already = [rng.choice([0, 0, 900, 2500]) for _ in range(days)]
    result = balance(lengths, days, already)
    assert result == sorted(result) and set(result) == set(range(days))
    best = min(cost(lengths, s, already) for s in every_split(lengths, days))
    assert cost(lengths, result, already) == pytest.approx(best)


def test_more_days_than_chapters():
    assert balance([5, 5, 5], 7) == [0, 3, 6]
    assert balance([5], 7) == [0]
    assert balance([], 7) == []
    assert balance([9, 1, 9], 3) == [0, 1, 2]
