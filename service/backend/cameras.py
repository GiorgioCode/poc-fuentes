"""Public camera catalogs. No guessed IDs, media addresses or fallback coordinates."""
import asyncio
import hashlib
import json
import re
import time
from collections import Counter
from urllib.parse import quote, urljoin, urlparse

import geonamescache
from bs4 import BeautifulSoup
from defusedxml import ElementTree as ET

from .core import ROOT, collection, feature, iso, public_url, read_cache, write_cache

COUNTRIES = {"AR": "Argentina", "CL": "Chile", "BO": "Bolivia", "PY": "Paraguay", "BR": "Brasil", "UY": "Uruguay", "ES": "España", "US": "Estados Unidos",
    "DE": "Alemania", "ID": "Indonesia", "NO": "Noruega", "TH": "Tailandia", "TW": "Taiwán"}
PROXY_HOSTS = {"etraffic.dgt.es", "informo.madrid.es", "cwwp2.dot.ca.gov"}
LIVE_STREAMS_PATH = ROOT / "data/live-environment-streams.geojson"
LIVE_STREAMS_REPO = "https://github.com/william-ricchiuti/Live-Environment-Streams"
ARGUS_PATH = ROOT / "data/argus-cameras.geojson"
ARGUS_REPO = "https://github.com/GoSlowPoke168/Argus"


def camera(identifier, lon, lat, name, country, media, source, kind="image", category="Tránsito", **extra):
    media, source = public_url(media), public_url(source)
    if not media or not source:
        return None
    return feature(identifier, lon, lat, {"name": name, "country": country, "category": category,
        "media_url": media, "media_type": kind, "source_url": source,
        "refresh_seconds": 90, "availability": "Medio publicado; reproducción por verificar", **extra})


def parse_live_streams(data):
    if not isinstance(data, dict) or data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        raise ValueError("GeoJSON Live Environment Streams inesperado")
    points, seen = [], set()
    precision = {"exact": "Posición de cámara publicada por el catálogo; precisión no verificada localmente",
        "city": "Referencia aproximada de ciudad o intercambiador publicada por el catálogo",
        "country_centroid": "Referencia aproximada de capital/país; no es la ubicación de la cámara"}
    for row in data["features"]:
        if not isinstance(row, dict) or row.get("type") != "Feature":
            continue
        props, geometry = row.get("properties"), row.get("geometry")
        if not isinstance(props, dict) or not isinstance(geometry, dict) or geometry.get("type") != "Point":
            continue
        coords = geometry.get("coordinates")
        media = public_url(props.get("url"))
        country = props.get("country_code")
        if not isinstance(coords, list) or len(coords) < 2 or not media or not isinstance(country, str) or not re.fullmatch(r"[A-Z]{2}", country):
            continue
        identifier = "les-"+hashlib.sha256(media.encode()).hexdigest()[:20]
        if identifier in seen:
            continue
        fmt, quality = props.get("url_type"), props.get("coordinates_quality")
        # Special handling is left to the provider's page; no arbitrary proxy.
        kind = "external" if props.get("source_url_requires") else {"hls": "video", "mp4": "video", "mjpeg": "image"}.get(fmt, "external")
        point = camera(identifier, coords[0], coords[1], props.get("name") or props.get("display_name") or "Cámara pública", country,
            media, media, kind=kind, category={"traffic": "Tránsito", "landmark": "Punto de interés", "lake": "Lago"}.get(props.get("environment"), "Cámara pública"),
            provider=props.get("attribution") or props.get("source_family") or "Live Environment Streams",
            catalog="Live Environment Streams", catalog_url=LIVE_STREAMS_REPO,
            catalog_attribution="Live Environment Streams (William Ricchiuti)", license="CC BY 4.0",
            media_format=fmt, approximate=quality != "exact", coordinate_source=precision.get(quality, "Precisión de coordenadas no publicada por el catálogo"),
            location=props.get("display_name"), availability="Medio publicado en catálogo; reproducción actual no verificada",
            **{key: props.get(key) for key in ("attribution", "source_family", "quality_tier", "scene_type", "resolution", "coordinates_quality", "status", "last_verified", "source_url_requires")})
        if point:
            points.append(point)
            seen.add(identifier)
    return points


async def live_streams():
    # The requested download is a local snapshot; loading never contacts cameras.
    return parse_live_streams(json.loads(LIVE_STREAMS_PATH.read_text(encoding="utf-8")))


def parse_argus(data):
    if not isinstance(data, dict) or data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        raise ValueError("GeoJSON Argus inesperado")
    metadata = data.get("metadata") or {}
    generated = iso(metadata.get("generated")) if metadata.get("generated") else None
    points, seen = [], set()
    categories = {"traffic": "Tránsito", "airport": "Aeropuerto", "aviation": "Aviación", "beach": "Playa",
        "landmark": "Punto de interés", "ski": "Esquí", "weather": "Meteorología", "nature": "Naturaleza", "water": "Agua", "port": "Puerto"}
    for row in data["features"]:
        if not isinstance(row, dict) or row.get("type") != "Feature":
            continue
        props, geometry = row.get("properties"), row.get("geometry")
        if not isinstance(props, dict) or not isinstance(geometry, dict) or geometry.get("type") != "Point":
            continue
        coords = geometry.get("coordinates")
        if not isinstance(coords, list) or len(coords) < 2:
            continue
        feed, stream, player = (public_url(str(props.get(k) or "").strip()) for k in ("feedUrl", "streamUrl", "playerUrl"))
        fmt = props.get("feedType")
        kind = {"image": "image", "image/jpeg": "image", "mjpeg": "image", "m3u8": "video", "mp4": "video"}.get(fmt, "external")
        if props.get("directEligible") is not True:
            kind = "external"
        media = (player or feed or stream) if kind == "external" else (stream or feed) if kind == "video" else feed
        # An explicitly published stream is independent of image eligibility.
        if stream and fmt in ("m3u8", "mp4") and props.get("source","").startswith("opencctv_"):
            media, kind = stream, "video"
        elif fmt == "iframe" and feed and props.get("directEligible") is True:
            media, kind = feed, "embed"
        elif fmt == "txdot-json" and feed and props.get("directEligible") is True and feed.startswith("https://its.txdot.gov/its/DistrictIts/GetCctvSnapshotByIcdId?"):
            media, kind = feed, "image"
        elif match := re.fullmatch(r"ipcamlive://([a-zA-Z0-9]+)", str(props.get("feedUrl"))):
            media = "https://g0.ipcamlive.com/player/player.php?alias=" + match[1]
            kind, fmt = "embed", "iframe"
        if not media:
            continue
        source_id = str(props.get("id") or media)
        identifier = "argus-"+hashlib.sha256(source_id.encode()).hexdigest()[:20]
        if identifier in seen:
            continue
        country_label = str(props.get("country") or "")
        country = country_label if re.fullmatch(r"[A-Z]{2}", country_label) else "ZZ"
        try:
            refresh = max(30, min(3600, float(props.get("updateRate", 90000))/1000))
        except (TypeError, ValueError):
            refresh = 90
        point = camera(identifier, coords[0], coords[1], props.get("name") or "Cámara pública", country, media, player or feed or stream or media,
            kind=kind, video_url=stream if kind=="image" and stream!=feed else None,
            route=props.get("route") or props.get("highway"), direction=props.get("direction"),
            category=categories.get(props.get("type"), props.get("type") or "Cámara pública"),
            provider=props.get("source") or "Argus", catalog="Argus", catalog_url=ARGUS_REPO,
            media_format="hls" if fmt == "m3u8" else fmt, location=props.get("city"),
            source_record_id=props.get("id"), country_label=country_label, refresh_seconds=refresh,
            direct_eligible=props.get("directEligible") is True, catalog_record_date=generated,
            coordinate_source="Coordenadas publicadas por Argus; precisión de montaje no especificada",
            availability="Medio publicado en catálogo; reproducción actual no verificada")
        if point:
            points.append(point)
            seen.add(identifier)
    return points


async def argus():
    return parse_argus(json.loads(ARGUS_PATH.read_text(encoding="utf-8")))


def media_key(url):
    parsed = urlparse(url)
    port = parsed.port
    host = parsed.hostname.lower()
    if ":" in host:
        host = "["+host+"]"
    netloc = host if port is None or (parsed.scheme, port) in (("https", 443), ("http", 80)) else f"{host}:{port}"
    return parsed._replace(netloc=netloc, fragment="").geturl()


def parse_dgt(data):
    if not isinstance(data.get("camaras"), list):
        raise ValueError("Catálogo DGT inesperado")
    return [camera("dgt-"+str(r["id"]), r.get("longitud"), r.get("latitud"),
        f'{r.get("carretera", "DGT")} · km {r.get("pk", "")}', "ES", r.get("imagen"),
        "https://www.dgt.es/conoce-el-estado-del-trafico/camaras-de-trafico/", provider="DGT", refresh_seconds=300,
        catalog_record_date=r.get("fecha")) for r in data["camaras"] if r.get("id")]


def parse_madrid(text):
    root = ET.fromstring(text)
    result = []
    for place in root.iter():
        if place.tag.split("}")[-1] != "Placemark":
            continue
        values = {n.tag.split("}")[-1]: n.text or "" for n in place.iter()}
        try:
            lon, lat, *_ = values["coordinates"].strip().split(",")
            img = BeautifulSoup(values.get("description", ""), "html.parser").find("img")
            if not img or not img.get("src"):
                continue
            media = str(img["src"])
            if media.startswith("http://informo.madrid.es/"):
                media = media.replace("http://", "https://", 1)
            fields = {n.get('name'): next((v.text for v in n.iter() if v.tag.split('}')[-1].lower() == 'value'), '') for n in place.iter() if n.tag.split('}')[-1] == 'Data'}
            name = values.get('name') or fields.get('Nombre') or 'Cámara de Madrid'
            stable = urlparse(media)._replace(query='', fragment='').geturl()
            result.append(camera("madrid-"+hashlib.sha256(stable.encode()).hexdigest()[:16], lon, lat,
                name, "ES", media, "https://informo.madrid.es/", provider="Ayuntamiento de Madrid", refresh_seconds=600))
        except (KeyError, ValueError):
            continue
    return result


def parse_caltrans(data):
    if not isinstance(data.get("data"), list):
        raise ValueError("Catálogo Caltrans inesperado")
    points = []
    for row in data["data"]:
        r = row.get("cctv", {})
        if str(r.get("inService")).lower() != "true":
            continue
        loc, image = r.get("location", {}), r.get("imageData", {})
        still = image.get("static", {}).get("currentImageURL")
        if not still:
            continue
        points.append(camera("caltrans-4-"+str(r.get("index")), loc.get("longitude"), loc.get("latitude"),
            loc.get("locationName", "Caltrans"), "US", still, "https://quickmap.dot.ca.gov/", provider="Caltrans D4",
            video_url=public_url(image.get("streamingVideoURL")), refresh_seconds=30,
            catalog_record_date=r.get("recordTimestamp", {}).get("recordDate")))
    return points


async def osm_country(http, code):
    query = f'''[out:json][timeout:18];area["ISO3166-1"="{code}"][admin_level=2]->.a;(nwr(area.a)["contact:webcam"];nwr(area.a)["webcam"];nwr(area.a)["man_made"="webcam"]["website"];);out center tags;'''
    async with http.overpass:
        data = await http.json("https://overpass-api.de/api/interpreter?data="+quote(query), ttl=86400)
    if "remark" in data:
        raise ValueError("Overpass: " + data["remark"][:160])
    if not isinstance(data.get("elements"), list):
        raise ValueError("Formato Overpass inesperado")
    points = []
    for row in data["elements"]:
        tags = row.get("tags", {})
        if tags.get("access") in ("private", "no"):
            continue
        media = tags.get("contact:webcam") or tags.get("webcam") or tags.get("website")
        if not public_url(media):
            continue
        p = urlparse(media).path.lower()
        kind = "image" if p.endswith((".jpg", ".jpeg", ".png")) else "video" if p.endswith((".m3u8", ".mp4")) else "external"
        center = row.get("center", row)
        points.append(camera(f'osm-{row["type"]}-{row["id"]}', center.get("lon"), center.get("lat"),
            tags.get("name", "Webcam pública"), code, media, f'https://www.openstreetmap.org/{row["type"]}/{row["id"]}',
            kind=kind, category="Webcam pública · clasificación OSM", provider="OpenStreetMap contributors", refresh_seconds=120,
            camera_direction=tags.get("camera:direction"),
            coordinate_source="Coordenadas del objeto OSM; posición de observación", license="ODbL"))
    return points


async def ushuaia(http):
    page = "https://turismoushuaia.com/contenidos/webcam-en-vivo-desde-ushuaia/"
    text = await http.text(page)
    soup = BeautifulSoup(text, "html.parser")
    player = next((str(n.get("src")) for n in soup.find_all("iframe") if re.match(r"https://www.youtube.com/embed/[\w-]{11}", str(n.get("src", "")))), None)
    if not player:
        raise ValueError("La página de Turismo Ushuaia no publica un reproductor reconocible")
    # Geocode the documented location, rather than inventing camera coordinates.
    # Nominatim: one query per day; no autocomplete or bulk geocoding.
    try:
        location = await http.json("https://nominatim.openstreetmap.org/search?format=json&limit=1&q="+quote("475 Avenida Prefectura Naval Argentina Ushuaia Argentina"), ttl=86400)
    except Exception:
        location = []
    if not location:
        # The official webcam page identifies Ushuaia. An explicitly approximate
        # city reference is preferable to guessing camera mounting coordinates.
        import geonamescache
        city = next(c for c in geonamescache.GeonamesCache().get_cities().values() if c['name'] == 'Ushuaia' and c['countrycode'] == 'AR')
        loc = {'lon': city['longitude'], 'lat': city['latitude']}
        coordinate_source = 'Centro de Ushuaia (GeoNames); cámara del puerto, montaje exacto no publicado'
    else:
        loc = location[0]
        coordinate_source = 'Punto de referencia: dirección de Turismo Ushuaia, geocodificada con OSM Nominatim'
    return [camera("ushuaia-turismo", loc["lon"], loc["lat"], "Puerto de Ushuaia · Turismo", "AR", player, page,
        kind="embed", category="Turística", provider="Secretaría de Turismo de Ushuaia",
        approximate=True, coordinate_source=coordinate_source)]


async def cctv(http, regional_only=False):
    async def dgt():
        return parse_dgt(await http.json("https://www.dgt.es/.content/.assets/json/camaras.json"))
    async def madrid():
        return parse_madrid(await http.text("https://informo.madrid.es/informo/tmadrid/CCTV.kml"))
    async def caltrans():
        return parse_caltrans(await http.json("https://cwwp2.dot.ca.gov/data/d4/cctv/cctvStatusD04.json"))
    async def daer():
        data = await http.json("https://www.daer.rs.gov.br/cameras-de-monitoramento/listfilho?carregarlocaisrelacionados=true")
        if not isinstance(data.get('itens'), dict):
            raise ValueError('Formato DAER inesperado')
        result = []
        for r in data['itens'].values():
            if not re.fullmatch(r'[a-zA-Z0-9-]+', r.get('urlamigavel', '')):
                continue
            locations = r.get('locais', {})
            for local in locations.values() if isinstance(locations, dict) else locations:
                gps = re.search(r'\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)', str(local.get('entidade', {}).get('pontos', '')))
                if gps:
                    page = 'https://www.daer.rs.gov.br/'+r['urlamigavel']
                    result.append(camera('daer-'+str(r['id']), gps[2], gps[1], r.get('titulo', 'DAER-RS'), 'BR', page, page,
                        kind='external', provider='DAER-RS', coordinate_source='Catálogo oficial DAER-RS', availability='Página pública de cámara; abrir fuente original'))
                    break
        return result
    jobs = [("Live Environment Streams · copia local", "MULTI", live_streams), ("Argus · copia local", "MULTI", argus), ("DGT", "ES", dgt), ("Madrid", "ES", madrid), ("Caltrans D4", "US", caltrans), ("DAER-RS", "BR", daer), ("Turismo Ushuaia", "AR", lambda: ushuaia(http))]
    if regional_only:
        jobs = jobs[2:]
    jobs += [(f"OSM {COUNTRIES[code]}", code, lambda code=code: osm_country(http, code)) for code in ("AR", "CL", "BO", "PY", "BR", "UY")]

    async def run(name, code, fn):
        key = 'camera-source-'+hashlib.sha256(name.encode()).hexdigest()[:20]
        old = read_cache(key)
        if old and time.time()-old.get('timestamp', 0) < 1800:
            return name, code, old['features'], None
        try:
            # All requests share a bounded semaphore in Upstream.
            result = await asyncio.wait_for(fn(), 180)
            features = [f for f in result if f]
            write_cache(key, {'features': features, 'fetched_at': iso(), 'timestamp': time.time()})
            return name, code, features, None
        except Exception as exc:
            old = read_cache(key)
            features = old.get('features', []) if old else []
            for f in features:
                f['properties']['cached_at'] = old['fetched_at']
                f['properties']['availability'] = 'Caché anterior; fuente no disponible'
            return name, code, features, str(exc)[:350] or type(exc).__name__

    results = await asyncio.gather(*(run(*job) for job in jobs))
    points, diagnostics, seen = [], [], set()
    for name, code, features, error in results:
        duplicates = 0
        for point in features:
            key = media_key(point["properties"]["media_url"])
            if key in seen:
                duplicates += 1
                continue
            seen.add(key)
            points.append(point)
        diagnostics.append({"source": name, "country": code, "count": len(features), "duplicates": duplicates, "error": error})
    names = {code: row["name"] for code, row in geonamescache.GeonamesCache().get_countries().items()}
    names.update(COUNTRIES)
    names["ZZ"] = "País sin código ISO publicado"
    countries = {**COUNTRIES, **{f["properties"]["country"]: names.get(f["properties"]["country"], f["properties"]["country"]) for f in points}}
    counts = Counter(f["properties"]["country"] for f in points)
    coverage = [{"code": code, "name": name, "count": counts[code],
        "note": "Medios publicados; verificar reproducción al abrir" if counts[code] else "Sin cámaras verificables en los catálogos consultados"} for code, name in countries.items()]
    if all(d["error"] for d in diagnostics):
        raise ValueError("Ningún catálogo CCTV respondió: " + "; ".join(d["source"]+": "+d["error"] for d in diagnostics)[:1200])
    return {"data": collection(points), "coverage": coverage, "diagnostics": diagnostics,
        "partial": any(d["error"] for d in diagnostics), "note": "Ubicaciones y medios publicados; no se garantiza emisión activa. Live Environment Streams y Argus: copias locales descargadas, sin actualización automática. Se unifican las URLs de medios repetidas; fechas y precisión declaradas por cada catálogo. Fuentes OSM consultadas una vez al día."}
