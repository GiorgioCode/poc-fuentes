"""Small adapters written for this PoC; source selection informed by ShadowBroker."""
import asyncio
import csv
import io
import json
import re
from datetime import date, datetime, timedelta, timezone
from defusedxml import ElementTree

from .astronomy import night_polygon, satellite_positions
from .core import collection, feature, iso, public_url, valid_polygon


async def earthquakes(http):
    d = await http.json("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson")
    if not isinstance(d.get("features"), list):
        raise ValueError("Formato USGS inesperado")
    result = []
    for r in d["features"]:
        p, c = r.get("properties", {}), (r.get("geometry") or {}).get("coordinates", [])
        if len(c) >= 2:
            result.append(feature(r.get("id"), c[0], c[1], {"name": p.get("title") or p.get("place"),
                "magnitude": p.get("mag"), "depth_km": c[2] if len(c)>2 else None,
                "observed_at": iso(p.get("time")) if p.get("time") else None, "source_url": p.get("url")}))
    return {"data": collection(result)}


async def weather(http):
    d = await http.json("https://api.weather.gov/alerts/active?status=actual")
    if not isinstance(d.get("features"), list):
        raise ValueError("Formato NWS inesperado")
    result, excluded = [], 0
    for r in d["features"]:
        p = r.get("properties", {})
        if not valid_polygon(r.get("geometry")):
            excluded += 1
            continue
        result.append({"type": "Feature", "geometry": r["geometry"], "properties": {
            "id": r.get("id"), "name": p.get("headline") or p.get("event"), "severity": p.get("severity"),
            "description": p.get("description"), "observed_at": iso(p["sent"]) if p.get("sent") else None,
            "expires": p.get("expires"), "source_url": p.get("web") or "https://www.weather.gov/"}})
    return {"data": collection(result), "note": f"{excluded} alertas sin geometría válida excluidas"}


async def satellites(http):
    # Sequential downloads, each persisted for 24 hours; no TLE 5-digit limit.
    rows = {}
    for group in ("visual", "stations"):
        data = await http.json(f"https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=json", ttl=86400)
        if not isinstance(data, list):
            raise ValueError("Formato CelesTrak inesperado")
        rows.update({str(r["NORAD_CAT_ID"]): r for r in data if "NORAD_CAT_ID" in r})
    result = satellite_positions(rows.values())
    if rows and not result["features"]:
        raise ValueError("No se pudieron propagar los elementos orbitales")
    return {"data": result, "note": "Grupos visual y stations; posiciones calculadas desde GP JSON/OMM"}


async def satnogs(http):
    d = await http.json("https://network.satnogs.org/api/stations/?format=json")
    if not isinstance(d, list):
        raise ValueError("Formato SatNOGS inesperado")
    return {"data": collection(feature(r["id"], r.get("lng"), r.get("lat"), {
        "name": r.get("name"), "status": r.get("status"), "observed_at": iso(r["last_seen"]) if r.get("last_seen") else None,
        "source_url": f'https://network.satnogs.org/stations/{r["id"]}/'}) for r in d)}


async def power(http):
    text = await http.text("https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv", ttl=604800)
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or "latitude" not in reader.fieldnames:
        raise ValueError("CSV WRI sin campos esperados")
    return {"data": collection(feature(r.get("gppd_idnr"), r.get("longitude"), r.get("latitude"), {
        "name": r.get("name"), "country": r.get("country_long"), "fuel": r.get("primary_fuel"), "capacity_mw": r.get("capacity_mw"),
        "catalog_version": "WRI 1.3.0 · 2021", "source_url": "https://github.com/wri/global-power-plant-database"}) for r in reader)}


async def trains(http):
    data = await http.json("https://api.amtraker.com/v3/trains")
    if not isinstance(data, dict) or any(not isinstance(v, list) for v in data.values()):
        raise ValueError("Formato Amtraker inesperado")
    return {"data": collection(feature(f"amtrak-{r.get('trainID', key)}", r.get("lon"), r.get("lat"), {
        "name": f'{r.get("routeName", "Tren")} · {r.get("trainNum", key)}', "status": r.get("trainTimely"),
        "speed": r.get("velocity"), "heading": r.get("heading"),
        "observed_at": iso(r.get("updatedAt") or r.get("lastValTS")) if r.get("updatedAt") or r.get("lastValTS") else None,
        "source_url": "https://www.amtraker.com/"}) for key, values in data.items() for r in values)}


def parse_kiwi(text):
    text = re.sub(r"^\s*//.*$", "", text, flags=re.M)
    text = re.sub(r"^\s*(?:var|const|let)\s+kiwisdr_com\s*=\s*", "", text).strip().rstrip(";")
    data = json.loads(re.sub(r",(\s*[\]}])", r"\1", text))
    if not isinstance(data, list):
        raise ValueError("Formato KiwiSDR inesperado")
    points = []
    for r in data:
        gps = re.search(r"\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)", str(r.get("gps", "")))
        url = public_url(r.get("url"))
        if not gps or not url or str(r.get("offline", "")).lower() == "yes":
            continue
        external = str(r.get("ext_api", ""))
        channels = int(external) if re.fullmatch(r"[0-9]{1,3}", external) else None
        import hashlib
        points.append(feature(hashlib.sha256(url.encode()).hexdigest()[:20], gps[2], gps[1], {
            "name": r.get("name", "KiwiSDR"), "source_url": url, "receiver_url": url,
            "location": r.get("loc"), "antenna": r.get("antenna"), "users": r.get("users"), "users_max": r.get("users_max"),
            "ext_api": channels,
            "availability": "Solo visor del operador según el directorio" if channels == 0 else "Comprobar al conectar",
            "bands": r.get("bands")}))
    return collection(points)


async def kiwisdr(http):
    try:
        body = await http.text("https://rx.linkfanel.net/kiwisdr_com.js", attempts=1)
        note = "Directorio público; estado de recepción variable"
    except Exception:
        body = await http.text("http://rx.linkfanel.net/kiwisdr_com.js")
        note = "Directorio obtenido por HTTP sin autenticación TLS; estado variable"
    return {"data": parse_kiwi(body), "note": note}


async def night(http):
    return {"data": night_polygon()}


GIBS_WMTS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/"


def modis_periods(xml):
    products = {f"MODIS_{name}_CorrectedReflectance_TrueColor": name for name in ("Terra", "Aqua")}
    periods = {}
    for layer in ElementTree.fromstring(xml).findall(".//{*}Layer"):
        name = products.get(layer.findtext("{*}Identifier"))
        if not name:
            continue
        for dimension in layer.findall("{*}Dimension"):
            if dimension.findtext("{*}Identifier", "").lower() != "time":
                continue
            for value in dimension.findall("{*}Value"):
                fields = (value.text or "").strip().split("/")
                if len(fields) == 1:
                    fields = [fields[0], fields[0], "P1D"]
                if len(fields) != 3 or fields[2] != "P1D":
                    continue
                start, end = (date.fromisoformat(v).isoformat() for v in fields[:2])
                periods.setdefault(name, []).append((start, end))
    if not periods:
        raise ValueError("NASA GIBS no publicó fechas de MODIS.")
    return periods


async def modis(http):
    xml = await http.text(GIBS_WMTS + "1.0.0/WMTSCapabilities.xml", limit=12_000_000)
    periods = await asyncio.to_thread(modis_periods, xml)
    cutoff = (datetime.now(timezone.utc) - timedelta(days=2)).date().isoformat()
    day = max(min(end, cutoff) for ranges in periods.values() for start, end in ranges if start <= cutoff)
    products = []
    for name in ("Terra", "Aqua"):
        if name in periods:
            template = GIBS_WMTS + f"MODIS_{name}_CorrectedReflectance_TrueColor/default/{day}/GoogleMapsCompatible_Level9/{{z}}/{{y}}/{{x}}.jpeg"
            products.append({"name": name, "periods": periods[name], "tile": template})
    default = next(p for p in products if any(a <= day <= b for a,b in p["periods"]))
    return {"raster": {"tiles": [default["tile"]], "products": products, "maxzoom": 9,
                       "date": day, "attribution": "NASA GIBS / MODIS Terra y Aqua", "dated": True},
            "note": "Prioridad a Terra. Aqua cubre las fechas sin imágenes de Terra."}


async def nightlights(http):
    return {"raster": {"tiles": ["https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg"],
        "maxzoom": 8, "date": "2012-01-01", "attribution": "NASA GIBS / VIIRS City Lights 2012", "dated": False}, "note": "Referencia histórica 2012; no telemetría actual"}


ADAPTERS = {name: globals()[name] for name in ("earthquakes", "weather", "satellites", "satnogs", "power", "trains", "kiwisdr", "night", "modis", "nightlights")}
