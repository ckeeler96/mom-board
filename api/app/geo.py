"""Great-circle maths on (lat, lon) pairs in degrees."""
from math import asin, atan2, cos, degrees, radians, sin, sqrt

EARTH_KM = 6371.0


def distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1, lat2, lon2 = map(radians, (*a, *b))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_KM * asin(min(1, sqrt(h)))


def along(a: tuple[float, float], b: tuple[float, float], fraction: float) -> tuple[float, float]:
    """The point a given fraction of the way along the shortest path from a to b."""
    angle = distance_km(a, b) / EARTH_KM
    if angle == 0:
        return a
    lat1, lon1, lat2, lon2 = map(radians, (*a, *b))
    p, q = sin((1 - fraction) * angle) / sin(angle), sin(fraction * angle) / sin(angle)
    x = p * cos(lat1) * cos(lon1) + q * cos(lat2) * cos(lon2)
    y = p * cos(lat1) * sin(lon1) + q * cos(lat2) * sin(lon2)
    z = p * sin(lat1) + q * sin(lat2)
    return degrees(atan2(z, sqrt(x * x + y * y))), degrees(atan2(y, x))
