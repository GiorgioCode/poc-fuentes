"""Fixed, small queries around the selected map centre."""
import time
from urllib.parse import urlencode, quote
from ..core import feature, iso, public_url
from . import register
from .events import points, records

AIR = "https://air-quality-api.open-meteo.com/v1/air-quality"
INAT = "https://api.inaturalist.org/v2/observations"
STAC = "https://earth-search.aws.element84.com/v1/search"
RADIO = "https://de1.api.radio-browser.info/json/stations/search"
LAST_CALL = {}


def bbox(lat, lon, delta):
    return ",".join(str(round(v, 4)) for v in (max(-180, lon-delta), max(-90, lat-delta),
                                              min(180, lon+delta), min(90, lat+delta)))


async def air(http, lat, lon):
    fields = "us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide"
    d = await http.json(f"{AIR}?latitude={lat}&longitude={lon}&domains=cams_global&current={fields}")
    current = d["current"]
    if not any(current.get(field) is not None for field in fields.split(",")):
        return points([])
    result = points([feature("cams", d["longitude"], d["latitude"], dict(
        name="Calidad del aire · estimación CAMS", observed_at=iso(current["time"]),
        **{key:current.get(key) for key in fields.split(",")}))])
    result["note"] = ("Modelo de Copernicus Atmosphere Monitoring Service. Datos de Open-Meteo CC BY 4.0. "
                      "Ni la Comisión Europea ni el ECMWF son responsables del uso de esta información.")
    return result


async def query(key, http, lat, lon):
    # LayerService serializes requests per layer, including changing regions.
    if time.monotonic() - LAST_CALL.get(key, -10) < 3:
        raise ValueError("Esperá tres segundos antes de consultar otra zona.")
    LAST_CALL[key] = time.monotonic()
    if key == "airquality":
        return await air(http, lat, lon)
    if key == "sentinel":
        rows = records(await http.json(f"{STAC}?collections=sentinel-2-l2a&bbox={bbox(lat,lon,.05)}&limit=12"))
        features = []
        for row in rows:
            p, g = row["properties"], row["geometry"]
            if g["type"] in ("Polygon","MultiPolygon"):
                features.append(dict(type="Feature", geometry=g, properties=dict(id=row["id"], name=row["id"],
                    observed_at=iso(p.get("datetime")), cloud_cover=p.get("eo:cloud_cover"),
                    source_url="https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/"+quote(row["id"],safe=""))))
        return points(features)
    params = urlencode(dict(lat=lat, lng=lon, radius=20, per_page=100, verifiable="true",
                            fields="id,geojson,time_observed_at,observed_on,taxon.name,taxon.preferred_common_name"))
    rows = records(await http.json(INAT+"?"+params), "results")
    features = []
    for row in rows:
        geo = row.get("geojson") or {}
        if geo.get("type") != "Point":
            continue
        taxon = row.get("taxon") or {}
        features.append(feature(row["id"], *geo["coordinates"][:2], dict(
            name=taxon.get("preferred_common_name") or taxon.get("name") or "Observación",
            category=taxon.get("name"), observed_at=iso(row.get("time_observed_at")), event_date=row.get("observed_on"),
            source_url=f"https://www.inaturalist.org/observations/{row['id']}", approximate=True)))
    return points(features)


async def radio(key, http):
    params = "?has_geo_info=true&hidebroken=true&limit=8000&order=clickcount&reverse=true"
    if key == "radio_ar":
        params += "&countrycode=AR"
    rows = await http.json(RADIO+params, attempts=1)
    if not isinstance(rows, list):
        raise ValueError("Directorio de emisoras inválido")
    return points(feature(r["stationuuid"], r.get("geo_long"), r.get("geo_lat"),
                  dict(name=r.get("name"), country=r.get("country"), category=r.get("tags","")[:150],
                       source_url=public_url(r.get("homepage")) or "https://www.radio-browser.info/",
                       listen_url=public_url(r.get("url_resolved")), approximate=True)) for r in rows)


GROUP = "Consultar en el mapa"
register("airquality", "Calidad del aire · modelo", GROUP, "Open-Meteo · CAMS · CC BY 4.0", "https://open-meteo.com/en/terms",
         "Estimación para la celda del centro. API gratuita sólo para uso no comercial.", "#9ee3c3", query, interval=3600, area=True, icon="weather")
register("wildlife", "Observaciones de fauna y flora", GROUP, "iNaturalist", "https://www.inaturalist.org/",
         "Hasta 100 registros verificables a 20 km del centro. Ubicaciones públicas, a veces ocultas o desplazadas.", "#aee276", query, area=True, interval=900, icon="nature")
register("sentinel", "Escenas Sentinel-2 · catálogo", GROUP, "Earth Search · Copernicus Sentinel-2 L2A", STAC,
         "Huellas de hasta 12 escenas cercanas al centro. Ver fecha y nubosidad en la ficha.", "#ffd787", query, kind="polygon", area=True, icon="bounds", interval=3600)
for key, region in [("radio_ar","Argentina"), ("radio_world","mundo")]:
    register(key, "Emisoras · "+region, "Radios y cámaras regionales", "Radio Browser · PDDL 1.0", "https://www.radio-browser.info/",
             "Hasta 8.000 emisoras con coordenadas, ordenadas por popularidad. Escucha externa según cada emisora.",
             "#fabe73", radio, icon="kiwisdr", interval=21600)
