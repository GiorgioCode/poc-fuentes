"""Georeferenced events and separately selectable orbital groups."""
import asyncio
from datetime import datetime, timezone, timedelta
from urllib.parse import urlencode
from . import register
from ..astronomy import satellite_positions
from ..core import collection, feature, iso, public_url

GDACS = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=EQ%3BTC%3BFL%3BVO%3BDR%3BWF"
EONET = "https://eonet.gsfc.nasa.gov/api/v3/events/geojson?status=open&limit=1000"
GVP = ("https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0"
       "&request=GetFeature&typeName=GVP-VOTW%3ASmithsonian_VOTW_Holocene_Volcanoes&outputFormat=application%2Fjson")
NHC = "https://www.nhc.noaa.gov/CurrentStorms.json"
TIDES = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=waterlevels"
LL2 = "https://ll.thespacedevs.com/2.3.0/launches/"
EVENTS = {"EQ":"Sismo", "TC":"Ciclón", "FL":"Inundación", "VO":"Volcán", "DR":"Sequía", "WF":"Incendio"}


def records(data, field="features"):
    rows = data.get(field) if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise ValueError(f"Falta la lista {field} del proveedor")
    return rows


def points(items):
    return {"data": collection(items)}


def normalize_events(key, rows):
    result = {}
    for row in rows:
        p, g = row.get("properties") or {}, row.get("geometry") or {}
        coords = g.get("coordinates") or []
        if key == "eonet" and g.get("type") == "LineString" and coords:
            dates = p.get("geometryDates") or []
            if len(dates) != len(coords):
                continue
            stamp, coords = max(zip(dates, coords), key=lambda v:v[0])
            p = {**p, "date": stamp}
        elif g.get("type") != "Point":
            continue
        if len(coords) < 2:
            continue
        if key == "gdacs":
            event = p["eventtype"]
            identifier = f"{event}-{p['eventid']}-{p['episodeid']}"
            item = dict(name=p.get("name"), country=p.get("country"), severity=p.get("alertlevel"),
                        category=EVENTS.get(event, event), event_date=p.get("fromdate"),
                        observed_at=iso(p.get("datemodified") or p.get("fromdate")),
                        source_url=public_url((p.get("url") or {}).get("report")))
        elif key == "volcanoes":
            identifier = p["Volcano_Number"]
            item = dict(name=p.get("Volcano_Name"), category=p.get("Primary_Volcano_Type"),
                        last_eruption=p.get("Last_Eruption_Year"), country=p.get("Country"),
                        elevation_m=p.get("Elevation"), source_url=f"https://volcano.si.edu/volcano.cfm?vn={identifier}")
        else:
            identifier = p["id"]
            item = dict(name=p.get("title"), observed_at=iso(p.get("date")),
                        category=", ".join(v["title"] for v in p.get("categories", [])),
                        source_url=public_url(p.get("link")), magnitude=p.get("magnitudeValue"), unit=p.get("magnitudeUnit"))
        point = feature(identifier, *coords[:2], item)
        if point and (identifier not in result or (item.get("observed_at") or "") >
                      (result[identifier]["properties"].get("observed_at") or "")):
            result[identifier] = point
    if rows and not result:
        raise ValueError("El proveedor no entregó geometrías utilizables")
    return points(result.values())


async def events(key, http):
    url = {"gdacs":GDACS, "eonet":EONET, "volcanoes":GVP}[key]
    return normalize_events(key, records(await http.json(url)))


async def tides(key, http):
    return points(feature(r["id"], r["lng"], r["lat"], dict(name=r["name"], location=r.get("state"),
                  category=r.get("tideType"), source_url=f"https://tidesandcurrents.noaa.gov/stationhome.html?id={r['id']}"))
                  for r in records(await http.json(TIDES), "stations"))


async def cyclones(key, http):
    return points(feature(r["id"], r.get("longitudeNumeric"), r.get("latitudeNumeric"), dict(name=r.get("name"),
                  category=r.get("classification"), wind_knots=r.get("intensity"), pressure_mb=r.get("pressure"),
                  observed_at=iso(r.get("lastUpdate")), source_url="https://www.nhc.noaa.gov/"))
                  for r in records(await http.json(NHC), "activeStorms"))


async def launches(key, http):
    now = datetime.now(timezone.utc)
    query = urlencode(dict(net__gte=(now-timedelta(days=30)).date(), net__lte=now.isoformat(timespec="seconds"),
                           ordering="-net", limit=30, mode="normal"))
    rows = records(await http.json(LL2+"?"+query, attempts=1), "results")
    items = []
    for r in rows:
        pad = r.get("pad") or {}
        items.append(feature(r["id"], pad.get("longitude"), pad.get("latitude"),
            dict(name=r["name"], location=pad.get("name"), country=(pad.get("country") or {}).get("name"),
                 status=(r.get("status") or {}).get("name"), event_date=r.get("net"), source_url=public_url(r.get("url")))))
    return points(items)


async def orbital(key, http):
    group = key.removeprefix("orbit_")
    data = await http.json(f"https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=json", ttl=86400)
    if not isinstance(data, list):
        raise ValueError("Formato orbital inesperado")
    result = await asyncio.to_thread(satellite_positions, data)
    if data and not result["features"]:
        raise ValueError("No se pudieron calcular posiciones orbitales")
    return {"data":result, "note":"Posición calculada por SGP4 cada minuto. Descarga de elementos cada 24 h."}


GROUP = "Ambiente y emergencias"
register("gdacs","Alertas de desastres",GROUP,"GDACS · ONU y Comisión Europea","https://www.gdacs.org/",
         "Sismos, ciclones, inundaciones, volcanes, sequías e incendios. Impacto estimado. Consultar avisos oficiales.", "#ff7a72", events, interval=900)
register("eonet","Eventos naturales abiertos",GROUP,"NASA EONET",EONET,
         "Incendios, tormentas, hielo y volcanes. Última ubicación disponible por evento, hasta 1.000 eventos.", "#f7b269", events, interval=900)
register("volcanoes","Volcanes del Holoceno",GROUP,"Smithsonian Institution · Global Volcanism Program","https://volcano.si.edu/",
         "Catálogo histórico mundial Volcanoes of the World. Uso no comercial. No indica actividad actual.", "#ff886b", events)
register("cyclones","Ciclones activos",GROUP,"NOAA NHC / CPHC",NHC,
         "Atlántico y Pacífico norte oriental y central. Posiciones del último boletín.", "#89d0ff", cyclones, interval=600, icon="weather", view=[-78,24,3])
register("tides","Estaciones de mareas",GROUP,"NOAA CO-OPS",TIDES,
         "EE. UU. y territorios. Estaciones de nivel del agua, sin medición en vivo.", "#55cece", tides, icon="water", view=[-81,28,6])
register("launches","Lanzamientos · últimos 30 días","Espacio","Launch Library 2 · The Space Devs",LL2,
         "Hasta 30 misiones por fecha prevista. Ubicación de la plataforma y estado publicado.", "#c5d3ff", launches, interval=1800)
for group, label in [("gps-ops","GPS"), ("galileo","Galileo"), ("glo-ops","GLONASS"), ("weather","Meteorología"),
                     ("science","Ciencia"), ("resource","Observación terrestre"), ("starlink","Starlink")]:
    register("orbit_"+group, "Satélites · "+label, "Espacio", "CelesTrak · Dr. T. S. Kelso",
             "https://celestrak.org/NORAD/elements/", "Estimaciones SGP4. Grupo orbital "+group+".",
             "#c792ff", orbital, interval=60, icon="satellites")
