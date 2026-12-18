"""Solar terminator and OMM/SGP4 positions, independent of network access."""
import math
from datetime import datetime, timezone

from sgp4 import omm
from sgp4.api import Satrec, jday

from .core import collection, feature, iso


def night_polygon(now=None):
    now = now or datetime.now(timezone.utc)
    jd = now.timestamp() / 86400 + 2440587.5
    d = jd - 2451545
    g = math.radians((357.529 + .98560028 * d) % 360)
    longitude = math.radians((280.459 + .98564736 * d + 1.915 * math.sin(g) + .020 * math.sin(2*g)) % 360)
    tilt = math.radians(23.439 - .00000036 * d)
    declination = math.asin(math.sin(tilt) * math.sin(longitude))
    ra = math.degrees(math.atan2(math.cos(tilt)*math.sin(longitude), math.cos(longitude)))
    gmst = (280.46061837 + 360.98564736629 * d) % 360
    subsolar = (ra - gmst + 180) % 360 - 180
    tangent = math.tan(declination) or 1e-12
    pole = -85.051129 if declination >= 0 else 85.051129
    edge = [[lon, max(-85.051129, min(85.051129, math.degrees(math.atan(-math.cos(math.radians(lon-subsolar))/tangent))))] for lon in range(-180, 181)]
    ring = [[-180, pole], *edge, [180, pole], [-180, pole]]
    return collection([{"type": "Feature", "id": "night", "geometry": {"type": "Polygon", "coordinates": [ring]}, "properties": {
        "id": "night", "name": "Noche · terminador solar aproximado", "observed_at": iso(now), "source_url": "https://gml.noaa.gov/grad/solcalc/calcdetails.html"}}])


def satellite_positions(elements, now=None):
    now = now or datetime.now(timezone.utc)
    jd, fr = jday(now.year, now.month, now.day, now.hour, now.minute, now.second + now.microsecond/1e6)
    t = ((jd+fr)-2451545)/36525
    gmst = math.radians((280.46061837 + 360.98564736629*((jd+fr)-2451545) + .000387933*t*t - t*t*t/38710000) % 360)
    features = []
    for row in elements:
        try:
            sat = Satrec()
            omm.initialize(sat, row)
            err, r, _ = sat.sgp4(jd, fr)
            if err:
                continue
            x = r[0]*math.cos(gmst) + r[1]*math.sin(gmst)
            y = -r[0]*math.sin(gmst) + r[1]*math.cos(gmst)
            z = r[2]
            p = math.hypot(x, y)
            lat = math.atan2(z, p*(1-.00669437999014))
            for _ in range(6):
                n = 6378.137/math.sqrt(1-.00669437999014*math.sin(lat)**2)
                lat = math.atan2(z+.00669437999014*n*math.sin(lat), p)
            alt = p/math.cos(lat)-n
            features.append(feature(row["NORAD_CAT_ID"], math.degrees(math.atan2(y, x)), math.degrees(lat), {
                "name": row.get("OBJECT_NAME", "Satélite"), "norad": str(row["NORAD_CAT_ID"]), "altitude_km": round(alt, 1),
                "epoch": iso(row["EPOCH"]), "observed_at": iso(now), "position_type": "Estimación orbital SGP4, no medición continua",
                "source_url": "https://celestrak.org/NORAD/elements/"}))
        except (KeyError, ValueError, TypeError, OverflowError, ZeroDivisionError):
            continue
    return collection(features)
