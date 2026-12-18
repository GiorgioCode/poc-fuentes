"""MapLibre requests only visible tiles. Fixed providers, no generic proxy."""
import json
from datetime import datetime, timezone, timedelta
from html import escape
from . import register
from ..core import ROOT

TILES = {}
GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/"
NOAA = "https://nowcoast.noaa.gov/geoserver/observations/"


async def tiles(key, http):
    r = TILES[key].copy()
    now = datetime.now(timezone.utc)
    if r["dated"]:
        r["date"] = (now - timedelta(days=2)).date().isoformat()
    url = r.pop("template").replace("{day}", r["date"])
    if key.startswith("noaa_"):
        # Request a new default frame even if the browser cached the previous one.
        url += "&_atlas=" + str(int(now.timestamp()) // 600)
    result = {"raster": {**r, "tiles": [url]}}
    if key == "seamarks":
        result["vector"] = {
            "type": "vector", "tiles": ["https://tiles.openwaters.io/seamap/{z}/{x}/{y}.pbf"],
            "minzoom": 8, "maxzoom": 14,
            "attribution": '<a href="https://openwaters.io/charts/seamap">© Open Waters: Seamap</a> · '
                           '<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>'}
    return result


def add(key, title, source, link, url, zoom, info, color="#9dcff6", *, size=256, credit=None,
        group="Imágenes mundiales", icon="modis", dated=False, date="", interval=86400,
        bounds=None, minzoom=0, scheme="xyz", view=None):
    TILES[key] = dict(template=url, date=date, dated=dated, attribution=credit or source,
                      maxzoom=zoom, minzoom=minzoom, size=size, bounds=bounds, scheme=scheme)
    register(key, title, group, source, link, info, color, tiles, icon=icon, view=view,
             kind="dem" if key == "relief" else "raster", interval=interval)


for key, label, layer, level, ext in [
        ("viirs", "VIIRS NOAA-21 · color natural", "VIIRS_NOAA21_CorrectedReflectance_TrueColor", 9, "jpg"),
        ("hls_s30", "Sentinel-2 · HLS S30", "HLS_S30_Nadir_BRDF_Adjusted_Reflectance", 12, "png"),
        ("hls_l30", "Landsat 8/9 · HLS L30", "HLS_L30_Nadir_BRDF_Adjusted_Reflectance", 12, "png"),
        ("blackmarble", "Luces nocturnas · 2016", "VIIRS_Black_Marble", 8, "png")]:
    daily = key != "blackmarble"
    info = "Mosaico diario. Puede haber nubes y demoras." if key == "viirs" else (
        "Escenas de 30 m. Acercá el mapa y cambiá la fecha si no hubo pasada o falta cobertura." if daily
        else "Black Marble, composición histórica del año 2016.")
    add(key, label, "NASA GIBS · " + label, "https://nasa-gibs.github.io/gibs-api-docs/",
        GIBS + layer + "/default/{day}/GoogleMapsCompatible_Level" + str(level) + "/{z}/{y}/{x}." + ext,
        level, info, dated=daily, date="" if daily else "2016-01-01", icon="modis" if daily else "nightlights")

add("water", "Frecuencia de agua superficial", "EC JRC/Google · Pekel et al. (2016) · Global Surface Water",
    "https://global-surface-water.appspot.com/download", "https://storage.googleapis.com/global-surface-water/tiles2021/occurrence/{z}/{x}/{y}.png",
    13, "1984–2021. Blanco ocasional, violeta 50 %, azul persistente. Referencia histórica.", "#63affd", icon="water")
add("geology", "Geología", "Macrostrat · mapas de sus editores originales · CC BY 4.0", "https://macrostrat.org/",
    "https://tiles.macrostrat.org/carto/{z}/{x}/{y}.png", 14, "Cobertura y escala variables según el mapa de origen.", "#ffa885", size=512)
add("gbif", "Biodiversidad · densidad de registros", "GBIF.org", "https://www.gbif.org/terms",
    "https://api.gbif.org/v2/map/occurrence/density/{z}/{x}/{y}@1x.png?style=classic.poly&bin=hex",
    14, "Densidad de observaciones históricas, condicionada por el esfuerzo de muestreo.", "#a2ed86", size=512, icon="nature")
add("relief", "Relieve sombreado", "Mapterhorn", "https://mapterhorn.com/attribution",
    "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp", 15, "Modelo de elevación terrestre Terrarium.", size=512, icon="volcanoes",
    credit='<a href="https://mapterhorn.com/attribution">© Mapterhorn y fuentes de elevación</a>')


# Display the original 256 px OpenSeaMap artwork at twice its native size.
add("seamarks", "Señalización marítima", "OpenSeaMap · Datos de Open Waters y OpenStreetMap",
    "https://www.openseamap.org/", "https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png", 18,
    "Acercate a la costa. Desde zoom 8 podés consultar las señales con datos disponibles. Sin validez para navegar.",
    size=512, group="Navegación marítima", icon="vessels", view=[-58.35, -34.6, 12],
    credit='<a href="https://www.openseamap.org/">OpenSeaMap · CC BY-SA 2.0</a> · '
           '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL</a>')

add("ski", "Pistas de esquí", "© www.opensnowmap.org · CC BY-SA · © OpenStreetMap contributors · ODbL",
    "https://www.opensnowmap.org/", "https://www.opensnowmap.org/pistes/{z}/{x}/{y}.png", 18,
    "Pistas y medios de elevación cartografiados. Sin estado de apertura.", icon="volcanoes", view=[-71.49,-41.16,13])

for key, title, service, layer, style, info, view in [
    ("clouds", "Nubosidad · infrarrojo", "satellite", "global_longwave_imagery_mosaic", "reflectance",
     "Mosaico horario entre 60° S y 60° N, con retraso de publicación. Incluye temperatura de superficie.", None),
    ("goes", "GOES · infrarrojo regional", "satellite", "goes_longwave_imagery", "goes-lir", "América del Norte.", [-95,38,4]),
    ("radar", "Radar de precipitación", "weather_radar", "conus_base_reflectivity_mosaic", "weather_radar_base_reflectivity",
     "Reflectividad en los 48 estados contiguos de EE. UU.", [-95,38,4]),
    ("lightning", "Densidad de rayos", "lightning_detection", "ldn_lightning_strike_density", "lightning_density",
     "Acumulación de 15 min. Pacífico y América, entre 25° S y 80° N. Resolución aproximada de 8 km.", [-64,-16,5])]:
    url = NOAA + service + "/ows?service=WMS&version=1.1.1&request=GetMap&layers=" + layer + "&styles=" + style
    url += "&format=image/png&transparent=true&width=256&height=256&srs=EPSG:3857&bbox={bbox-epsg-3857}"
    add("noaa_"+key, title, "NOAA nowCOAST", "https://nowcoast.noaa.gov/", url, 8, info,
        group="Tiempo observado", icon="weather", interval=600, view=view,
        credit="NOAA/NWS nowCOAST · Vaisala NLDN/GLD360" if key=="lightning" else "NOAA nowCOAST · NWS/OAR MRMS · NESDIS GOES")

for row in json.loads((ROOT/"data/atlas/imagery.json").read_text()):
    bounds = row["bounds"]
    view = None
    if bounds:
        w, s, e, n = bounds
        view = [(w+e)/2, (s+n)/2, max(7, row["minzoom"])]
        if row["id"].startswith("kartverket"):
            view = [10.74,59.9,max(9,row["minzoom"])]
        if row["id"].startswith("gsi-"):
            view = [139.7,35.7,10]
    add(row["id"], row["title"], row["source"], row["license"], row["url"], row["maxzoom"],
        f"Visible desde zoom {row['minzoom']}. " + row["period"].replace("present","actualidad"),
        credit=f'<a href="{escape(row["license"])}">{escape(row["credit"])}</a>',
        minzoom=row["minzoom"], bounds=bounds, view=view, scheme=row["scheme"], group="Cartografía regional")
