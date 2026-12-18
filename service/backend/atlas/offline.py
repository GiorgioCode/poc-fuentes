"""Decode the bundled snapshots on demand. No provider requests."""
import asyncio
import json
from math import floor
from zipfile import ZipFile

from . import register
from ..core import ROOT, collection, feature

DATA = ROOT / "data/atlas"


def read(archive, filename):
    with ZipFile(DATA / (archive + ".zip")) as z:
        return json.loads(z.read(filename))


def airports():
    for ident, iata, name, lat, lon, size, city, country, ft, runways, *icao in read("ourairports", "airports.json")["rows"]:
        yield feature(ident, lon, lat, dict(name=name, country=country, location=city,
            airport_code=" · ".join(filter(None, [iata, *(icao or [ident])])), altitude_ft=ft,
            runways=runways, source_url=f"https://ourairports.com/airports/{ident}/"))


def settlements(rows):
    for name, lat, lon, population, country, qid in rows:
        yield feature(qid, lon, lat, dict(name=name, country=country, population=population,
                                         source_url=f"https://www.wikidata.org/wiki/{qid}"))


def towns(lat, lon):
    # One 5° cell and its neighbours. Respect the antimeridian.
    south, west = floor(lat / 5) * 5, floor(lon / 5) * 5
    with ZipFile(DATA / "wikidata_places.zip") as z:
        for y in (south-5, south, south+5):
            for x in (west-5, west, west+5):
                file = f"{y}_{(x+180)%360-180}.json"
                if file in z.NameToInfo:
                    yield from settlements(json.loads(z.read(file))["rows"])


def ring(values, decimals):
    x = y = 0
    result = []
    for dx, dy in zip(values[::2], values[1::2]):
        x += dx
        y += dy
        result.append([x / 10**decimals, y / 10**decimals])
    if result and result[0] != result[-1]:
        result.append(result[0])
    return result


def boundaries(key):
    for i, r in enumerate(read("natural_earth", key + ".json")["features"]):
        if key in ("regions", "marine"):
            parts = [[p if p[0] == p[-1] else [*p, p[0]]] for p in r["polygons"] if len(p) >= 3]
        else:
            parts = [[ring(s, r.get("d", 3)) for s in part] for part in r["polygons"]]
        if parts:
            yield dict(type="Feature", geometry=dict(type="MultiPolygon", coordinates=parts),
                       properties=dict(id=str(i), name=r["name"], country=r.get("country"),
                                       category=r.get("featurecla") or r.get("type"), code=r.get("iso")))


def positions(coords):
    if isinstance(coords[0], (float, int)):
        yield coords
    else:
        for part in coords:
            yield from positions(part)


def infrastructure(key):
    with ZipFile(DATA / (key + ".zip")) as z, z.open(key + ".geojsonl") as stream:
        for line in stream:
            row = json.loads(line)
            tags = row["properties"].get("tags") or {}
            coords = list(positions(row["geometry"]["coordinates"]))
            xs, ys = zip(*(p[:2] for p in coords))
            label = "Represa" if key == "dams" else "Centro de datos"
            yield feature(row["id"], (min(xs)+max(xs))/2, (min(ys)+max(ys))/2, dict(
                name=tags.get("name") or f"{label} · OSM {row['id']}",
                operator=tags.get("operator"), approximate=row["geometry"]["type"] != "Point"))


def areas():
    data = read("osm_military_names", "names.json")
    for code, name, lon, lat, *rest in data["records"]:
        yield feature(code, lon, lat, dict(name=name, category=data["classes"][rest[-2]],
                                          approximate=True))


def snapshots(key, lat=None, lon=None):
    if key == "airports":
        items = airports()
    elif key == "cities":
        items = settlements(read("wikidata_cities", "cities.json")["rows"])
    elif key == "towns":
        items = towns(lat, lon)
    elif key in ("datacenters", "dams"):
        items = infrastructure(key)
    elif key == "osm_areas":
        items = areas()
    elif key in ("cables", "landings"):
        name = "cable" if key == "cables" else "landing-point"
        items = read("telegeography_submarine_cables", name + "-geo.json")["features"]
        for row in items:
            p = row["properties"]
            row["properties"] = dict(id=p["id"], name=p["name"],
                source_url=f"https://www.submarinecablemap.com/{name}/{p['id']}", approximate=True)
    else:
        items = boundaries(key)
    return {"data": collection(items)}


async def load(key, http, **context):
    return await asyncio.to_thread(snapshots, key, **context)


def add(key, name, source, url, note, color, **kwargs):
    register(key, name, "Catálogos locales", source, url, note, color, load, local=True, **kwargs)


add("airports", "Aeropuertos", "OurAirports · dominio público", "https://ourairports.com/data/",
    "Selección mundial de noviembre de 2026. Pistas y códigos publicados.", "#84d7ff")
for key, name, note in [("cities", "Ciudades", "Desde 15.000 habitantes. Cobertura mundial parcial."),
                        ("towns", "Localidades menores", "De 1.000 a 14.999 habitantes. Nueve celdas de 5° alrededor del centro.")]:
    add(key, name, "Wikidata · CC0", "https://www.wikidata.org/", note + " Catálogo de noviembre de 2026.",
        "#ffcd94" if key == "cities" else "#caefaf", icon="nightlights", area=key == "towns")
for key, name, color in [("countries", "Países y territorios", "#93ceff"), ("states_provinces", "Provincias y estados", "#ffb8b0"),
                         ("regions", "Regiones físicas", "#cddd7c"), ("marine", "Mares y regiones oceánicas", "#56d3ed")]:
    add(key, name, "Natural Earth · dominio público", "https://www.naturalearthdata.com/",
        "Límites mundiales simplificados de referencia, sin carácter oficial.", color, kind="polygon", icon="bounds")
for key, name, color, credit in [
        ("datacenters", "Centros de datos", "#abafff", "OpenStreetMap"),
        ("dams", "Represas", "#47e0ce", "OpenInfraMap · OpenStreetMap"),
        ("osm_areas", "Áreas militares cartografiadas", "#c5ca85", "Overture · OpenStreetMap")]:
    add(key, name, credit + " · ODbL", "https://www.openstreetmap.org/copyright",
        "Inventario parcial. Marcadores de referencia, sin información operativa.", color,
        credit=credit+' · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors · ODbL</a>')
for key, name in [("cables", "Cables submarinos"), ("landings", "Puntos de amarre de cables")]:
    add(key, name, "© TeleGeography · CC BY-NC-SA 3.0", "https://www.submarinecablemap.com/",
        "Sólo uso no comercial. Trazado esquemático de mayo de 2026. Compartir bajo la misma licencia.",
        "#ec88e7" if key == "cables" else "#e2b5ff", kind="line" if key == "cables" else "points", icon="cables",
        credit='© <a href="https://www.submarinecablemap.com/">TeleGeography</a> · <a href="https://creativecommons.org/licenses/by-nc-sa/3.0/">CC BY-NC-SA 3.0</a>')
