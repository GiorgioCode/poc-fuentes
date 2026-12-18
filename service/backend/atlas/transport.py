"""GTFS-RT vehicle positions, GBFS stations and public traffic camera catalogs."""
import asyncio
import math
import re
from google.transit.gtfs_realtime_pb2 import FeedMessage
from . import register
from .events import points, records
from ..core import feature, iso
from ..marine import HEADERS

VEHICLES = {
    "rail_fi": ("Trenes · Finlandia", "Fintraffic / digitraffic.fi · CC BY 4.0",
                "https://rata.digitraffic.fi/api/v1/trains/gtfs-rt-locations", [25,62,5]),
    "renfe": ("Renfe · Cercanías", "Renfe Open Data",
              "https://gtfsrt.renfe.com/vehicle_positions.pb", [-3.7,40.42,7]),
    "renfe_ld": ("Renfe · media y larga distancia", "Renfe Open Data",
                 "https://gtfsrt.renfe.com/vehicle_positions_LD.pb", [-3.7,40.42,6]),
    "rio_bus": ("Colectivos · Río de Janeiro", "SMTR Rio · CC BY 4.0",
                "https://dados.mobilidade.rio/gtfs/realtime/onibus/vehicle-positions", [-43.3,-22.9,10]),
    "rio_brt": ("BRT · Río de Janeiro", "SMTR Rio · CC BY 4.0",
                "https://dados.mobilidade.rio/gtfs/realtime/brt/vehicle-positions", [-43.4,-22.9,10])
}
TFL = "https://api.tfl.gov.uk/Place/Type/JamCam"
CAMFI = "https://tie.digitraffic.fi/api/weathercam/v1/stations"


def gtfs(data):
    feed = FeedMessage.FromString(data)
    if not feed.IsInitialized():
        raise ValueError("GTFS-Realtime incompleto")
    features = []
    for e in feed.entity:
        v, pos = e.vehicle, e.vehicle.position
        if e.is_deleted or not pos.HasField("longitude") or not pos.HasField("latitude"):
            continue
        if pos.longitude == pos.latitude == 0:
            continue
        features.append(feature(e.id, pos.longitude, pos.latitude, dict(
            name=v.vehicle.label or v.vehicle.id or v.trip.trip_id or e.id,
            route=v.trip.route_id, trip=v.trip.trip_id, stop=v.stop_id,
            observed_at=iso(v.timestamp) if v.timestamp else None,
            heading=pos.bearing if pos.HasField("bearing") and math.isfinite(pos.bearing) else None,
            speed_kmh=round(pos.speed*3.6,1) if pos.HasField("speed") and math.isfinite(pos.speed) else None)))
    return points(features)


async def vehicles(key, http):
    data = await http.binary(VEHICLES[key][2], headers=HEADERS if key=="rail_fi" else None)
    return gtfs(data)


async def cameras(key, http):
    result = []
    if key == "tfl":
        for row in await http.json(TFL):
            p = {item.get("key"):item.get("value") for item in row.get("additionalProperties", [])}
            image = p.get("imageUrl") or ""
            if str(p.get("available")).lower() != "true" or not re.fullmatch(
                    r"https://s3-eu-west-1\.amazonaws\.com/jamcams\.tfl\.gov\.uk/[\d.]+\.jpg", image):
                continue
            result.append(feature(row["id"], row.get("lon"), row.get("lat"),
                                  dict(name=row.get("commonName"), picture=image, source_url=image)))
    else:
        rows = records(await http.json(CAMFI, headers=HEADERS))
        for row in rows:
            p = row["properties"]
            if p.get("collectionStatus") != "GATHERING":
                continue
            views = [r["id"] for r in p.get("presets",[]) if r.get("inCollection") and re.fullmatch(r"C\d{7}",r["id"])]
            if views:
                result.append(feature(views[0], *row["geometry"]["coordinates"][:2], dict(
                    name=p.get("name") or views[0], camera_views=",".join(views),
                    source_url=f"https://weathercam.digitraffic.fi/{views[0]}.jpg")))
    return points(result)


async def bikes(key, http):
    root = bike_url(key)
    info, status = await asyncio.gather(http.json(root+"station_information.json",ttl=86400),
                                       http.json(root+"station_status.json",attempts=1))
    by_id = {str(r["station_id"]):r for r in records(status["data"], "stations")}
    result = []
    for r in records(info["data"], "stations"):
        ident = str(r["station_id"])
        s = by_id.get(ident)
        if s:
            result.append(feature(ident, r["lon"], r["lat"], dict(name=r["name"], bikes=s.get("num_bikes_available"),
                                  docks=s.get("num_docks_available"), observed_at=iso(s.get("last_reported") or status.get("last_updated")))))
    return points(result)


def bike_url(key):
    return f"https://{key[5:]}.publicbikesystem.net/customer/gbfs/v2/en/"


for key, (name, source, url, view) in VEHICLES.items():
    register(key, name, "Movilidad regional", source, url, "Posiciones GTFS-Realtime publicadas, sin extrapolación. Conversión a GeoJSON.",
             "#81d8ef", vehicles, icon="bus" if key.startswith("rio") else "trains", view=view, interval=60)
for city, label, centre in [("santiago","Santiago",[-70.65,-33.44]), ("bogota","Bogotá",[-74.08,4.65]),
                           ("riodejaneiro","Río de Janeiro",[-43.18,-22.95]), ("saopaulo","São Paulo",[-46.63,-23.55]),
                           ("portoalegre","Porto Alegre",[-51.22,-30.03]), ("curitiba","Curitiba",[-49.27,-25.43]),
                           ("salvador","Salvador",[-38.50,-12.98]), ("recife","Recife",[-34.88,-8.05]),
                           ("brasilia","Brasilia",[-47.88,-15.79])]:
    key = "bike_"+city
    register(key, "Bicicletas · "+label, "Bicicletas compartidas", "Tembici / Bike Itaú · GBFS",
             bike_url(key)+"station_status.json", "Bicicletas y anclajes informados por estación. Uso local.",
             "#88da9c", bikes, icon="bike", interval=180, view=[*centre,12])
for key, name, source, url, view in [
    ("tfl","Cámaras · Londres","Powered by TfL Open Data", TFL, [-.13,51.51,11]),
    ("weathercams","Cámaras viales · Finlandia","Fintraffic / digitraffic.fi · CC BY 4.0", CAMFI, [25,62,5])]:
    register(key, name, "Radios y cámaras regionales", source, url, "Fotos del proveedor al seleccionar una estación. Hora de captura sin verificar.",
             "#81dfcc", cameras, interval=1800, icon="cctv", view=view)
