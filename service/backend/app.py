from contextlib import asynccontextmanager
from urllib.parse import urlparse
from typing import Literal
import asyncio
import json
import hmac
import base64
import re
import time

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.responses import Response, JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .cameras import PROXY_HOSTS
from .core import iso, public_url
from . import camera_index
from .config import setting
from .service import LayerService
from .atlas import REGIONAL, LOCAL
from . import entities, news, translation, news_trends, news_analysis
from .news_topics import TOPICS
from .kiwi import inspect_station, station_state, nearby_receivers, receive as receive_kiwi

service = LayerService()
media_cache = {}
media_locks = {}


@asynccontextmanager
async def lifespan(app):
    yield
    await service.http.close()


app = FastAPI(title="PoC - Fuentes", version="0.1.0", lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=[h.strip() for h in setting("ATLAS_API_HOSTS","127.0.0.1,localhost,testserver").split(",") if h.strip()])


@app.middleware("http")
async def headers(request, call_next):
    if request.url.path != "/api/health":
        secret = setting("ATLAS_SERVICE_SECRET")
        supplied = request.headers.get("authorization", "")
        if len(secret) < 32 or not hmac.compare_digest(supplied.encode(), ("Bearer " + secret).encode()):
            return JSONResponse({"detail": "Acceso no autorizado"}, status_code=401, headers={"Cache-Control":"no-store"})
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.get("/api/health")
async def health():
    return {"status": "ok", "time": iso(), "mode": "api"}


@app.get("/api/layers")
async def layers():
    return {"layers": service.catalog()}


@app.get("/api/layers/{layer_id}")
async def layer(layer_id: str, indexed:bool=False, lat: float = Query(-34.6, ge=-90, le=90), lon: float = Query(-58.4, ge=-180, le=180), radius: int = Query(250, ge=1, le=250), provider: Literal['adsb_fi', 'adsb_lol'] = 'adsb_fi'):
    try:
        if layer_id == 'cctv' and indexed:
            index = camera_index.manifest()
            metadata = service.metadata('cctv')
            return {"layer": {**metadata, "state":"ready", "count":index["count"], "error":None, "stale":False},
                    "camera_index": index, "data":{"type":"FeatureCollection","features":[]},
                    "coverage":[{"code":cc,"name":cc,"count":n} for cc,n in index["countries"].items()]}
        if layer_id=='gdelt':
            result=await unified_news()
            metadata=service.metadata('gdelt')
            count=result['summary']['map_point_count']
            return {'layer':{**metadata,'count':count,'state':'ready' if count else 'empty','error':None},
                    'data':result['map'],'summary':result['summary'],
                    'note':result['coverage']+' '+result['summary']['location_note']}
        params = dict(lat=lat, lon=lon) if layer_id in REGIONAL else {}
        if layer_id == 'aircraft':
            params.update(lat=lat, lon=lon, radius=radius, provider=provider)
        payload = await service.get(layer_id, **params)
        if layer_id in LOCAL:
            body = await asyncio.to_thread(json.dumps, payload, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
            return Response(body, media_type='application/json')
        if layer_id == 'cctv' and 'data' in payload:
            # Hundreds of thousands of cameras: keep stream URLs and metadata in
            # the backend. /api/cameras/{id} supplies them when a point is opened.
            data = payload['data']
            fields = ("id","name","camera_direction","approximate")
            if "index_version" in payload:
                fields += ("country","provider","category","location","media_type","media_format")
            payload = {**payload, 'data': {**data, 'features': [
                {**point, 'properties': {key:point["properties"][key] for key in fields
                    if point["properties"].get(key) is not None}}
                for point in data['features']]}}
            return Response(json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(',', ':')), media_type='application/json')
        return payload
    except KeyError:
        raise HTTPException(404, "Capa inexistente")


@app.get('/api/wikidata/search')
async def wikidata_search(q: str = Query(..., min_length=2, max_length=120)):
    if len(q.strip()) < 2:
        raise HTTPException(422, 'Ingresá al menos dos caracteres de búsqueda')
    try:
        return await entities.search(service.http, q.strip())
    except Exception as exc:
        raise HTTPException(502, 'Wikidata no disponible: '+str(exc)[:250])


@app.get('/api/wikidata/entities/{qid}')
async def wikidata_entity(qid: str):
    if not re.fullmatch(r'Q[1-9]\d{0,12}', qid):
        raise HTTPException(422, 'Identificador Wikidata inválido')
    try:
        return await entities.entity(service.http, qid)
    except LookupError:
        raise HTTPException(404, 'Entidad Wikidata inexistente')
    except Exception as exc:
        raise HTTPException(502, 'Wikidata no disponible: '+str(exc)[:250])


@app.get('/api/gdelt/{identifier}/related')
async def related_gdelt(identifier: str):
    payload = await service.get('gdelt')
    features = payload.get('data', {}).get('features', [])
    selected = next((f for f in features if f['properties']['id'] == identifier), None)
    if not selected:
        raise HTTPException(404, 'Evento no registrado')
    url = selected['properties']['source_url']
    return {'source_url': url, 'events': [f['properties'] for f in features if f['properties']['source_url'] == url][:100],
        'note': 'Vínculo por URL de la noticia publicada; no implica causalidad ni verificación independiente.'}


@app.get('/api/gdelt/{identifier}/article')
async def gdelt_article(identifier: str):
    item = await service.find('gdelt', identifier)
    if not item:
        raise HTTPException(404, 'Evento no registrado')
    return await news.article(service.http, item['source_url'])


@app.get('/api/news/trends')
async def news_ranking(hours: int = Query(24,ge=24,le=720)):
    return await news_trends.analyze(service.http,hours)


async def unified_news(hours=24,q='',topics=None,country='',located_only=False):
    catalog,events=await asyncio.gather(news_trends.catalog(service.http),service.get('gdelt'))
    features=await asyncio.to_thread(news_analysis.enrich_cached_headlines,events.get('data',{}).get('features',[]))
    result=await asyncio.to_thread(news_analysis.analyze,catalog['articles'],features,
                                   q,topics,country,located_only,hours)
    started=catalog.get('history_started_at',iso(catalog['at']))
    stamp=time.time()
    event_layer=events.get('layer',{})
    result.update(updated_at=iso(catalog['at']),window_hours=hours,history_started_at=started,
        history_partial=news_analysis._stamp(started)>stamp-hours*3600 or len(catalog['articles'])>=news_trends.MAX_ARTICLES or hours>24,
        article_count=result['summary']['article_count'],
        sources=[*catalog['sources'],{'name':'GDELT Events','url':'https://www.gdeltproject.org/data.html',
            'state':'ready' if not event_layer.get('stale') and event_layer.get('state') in ('ready','partial','empty') else 'stale' if events.get('data',{}).get('features') else 'unavailable',
            'fetched_at':event_layer.get('fetched_at'),'articles':result['summary']['gdelt_records']}],
        method='Se deduplican enlaces de RSS y GDELT. El ranking prioriza familias editoriales distintas, cantidad de noticias y actividad reciente; la similitud de titulares es orientativa.',
        coverage='Busca en titulares, resúmenes, actores, lugares y enlaces del catálogo consultado. RSS conserva hasta 30 días y 5.000 noticias; GDELT aporta hasta 24 horas de registros. No es un archivo mundial exhaustivo ni mide audiencias.')
    return result


@app.get('/api/news/analysis')
async def news_tool(hours: int = Query(24,ge=24,le=720),q: str = Query('',max_length=180),
                    topics: str|None = Query(None,max_length=300),country: str = Query('',pattern='^([A-Za-z]{2})?$'),located_only: bool = False):
    selected=None if topics is None else list(dict.fromkeys(value for value in topics.split(',') if value))
    if selected is not None and any(value not in TOPICS for value in selected):
        raise HTTPException(422,'Tema de noticias no admitido')
    return await unified_news(hours,q.strip(),selected,country.upper(),located_only)


@app.get('/api/news/articles/{identifier}/article')
async def rss_article(identifier: str):
    item=news_trends.find(identifier)
    if not item:
        raise HTTPException(404,'Noticia RSS no registrada o caducada')
    return await news_trends.article(service.http,item)


@app.post('/api/news/articles/{identifier}/translate')
async def rss_translate(identifier: str, request: Request, source: str = Query('auto',pattern='^[a-z]{2,4}$'), target: str = Query('es',pattern='^es$')):
    item=news_trends.find(identifier)
    if not item:
        raise HTTPException(404,'Noticia RSS no registrada o caducada')
    article=await news_trends.article(service.http,item)
    try:
        return await translation.translate_article(service.http,article,source,target,cancelled=request.is_disconnected)
    except translation.TranslationError as exc:
        raise HTTPException(exc.status,str(exc))


@app.post('/api/gdelt/{identifier}/translate')
async def gdelt_translate(identifier: str, request: Request, source: str = Query('auto', pattern='^[a-z]{2,4}$'), target: str = Query('es', pattern='^es$')):
    if source not in translation.LANGUAGES | {'auto'}:
        raise HTTPException(422, 'Idioma de origen no admitido')
    item = await service.find('gdelt', identifier)
    if not item:
        raise HTTPException(404, 'Evento no registrado')
    article = await news.article(service.http, item['source_url'])
    try:
        return await translation.translate_article(service.http, article, source, target, cancelled=request.is_disconnected)
    except translation.TranslationError as exc:
        raise HTTPException(exc.status, str(exc))


@app.get("/api/cameras/index/{page}")
async def camera_page(page: int, version:str):
    meta = camera_index.manifest()
    if version != meta["version"]:
        raise HTTPException(409, "El catálogo cambió. Actualizar la capa.")
    if not 0 <= page < meta["pages"]:
        raise HTTPException(404, "Página inexistente")
    return Response(await asyncio.to_thread(camera_index.read, "map/"+str(page)),media_type="application/json")


@app.get("/api/cameras/{identifier}")
async def camera(identifier: str):
    if identifier.startswith(("argus-", "les-")):
        result = await asyncio.to_thread(camera_index.detail,identifier)
    else:
        result = await service.find("cctv", identifier)
    if not result:
        raise HTTPException(404, "Cámara no registrada")
    if result.get("provider")=="windy" and setting("WINDY_API_KEY"):
        match = re.fullmatch(r"windy_([0-9]+)", str(result.get("source_record_id")))
        if match:
            try:
                data = await service.http.json("https://api.windy.com/webcams/api/v3/webcams/"+match[1]+"?include=images",
                    headers={"x-windy-api-key":setting("WINDY_API_KEY")}, attempts=1)
                images=data.get("images",{})
                preview=public_url((images.get("current") or {}).get("preview")) or public_url((images.get("daylight") or {}).get("preview"))
                if preview:
                    result.update(media_url=preview,temporary_image=True)
            except Exception:
                pass  # Keep the published image and operator link.
    return result


@app.websocket("/api/receivers/{identifier}/stream")
async def receiver_stream(websocket: WebSocket, identifier: str):
    async def lookup(key):
        return await service.find("kiwisdr", key)
    await receive_kiwi(websocket, identifier, lookup)


@app.get("/api/receivers/status")
async def receiver_status(ids: str = Query(min_length=1, max_length=83)):
    keys = set(ids.split(","))
    if len(keys) > 4 or not all(re.fullmatch(r"[a-f0-9]{20}", k) for k in keys):
        raise HTTPException(422, "Se admiten hasta cuatro identificadores del directorio.")
    directory = await service.get("kiwisdr")
    items = [f["properties"] for f in directory.get("data", {}).get("features", []) if f["id"] in keys]
    async def status(item):
        return {"id":item["id"], **station_state(item, await inspect_station(item))}
    return {"receivers":await asyncio.gather(*(status(item) for item in items))}


@app.get("/api/receivers/{identifier}")
async def receiver(identifier: str):
    result = await service.find("kiwisdr", identifier)
    if not result:
        raise HTTPException(404, "Receptor no registrado")
    return result


@app.get("/api/receivers/{identifier}/nearby")
async def nearby(identifier: str, freq: float | None = Query(None, ge=0, le=2000000)):
    directory = await service.get("kiwisdr")
    result = await nearby_receivers(directory.get("data", {}).get("features", []), identifier, freq)
    if result is None:
        raise HTTPException(404, "Receptor no registrado")
    return {"receivers": result}


@app.get("/api/cameras/{identifier}/image")
async def camera_image(identifier: str):
    item = await camera(identifier)
    txdot = item.get("media_format")=="txdot-json" and item["media_url"].startswith("https://its.txdot.gov/its/DistrictIts/GetCctvSnapshotByIcdId?")
    if item.get("media_type") != "image" or (not txdot and urlparse(item["media_url"]).hostname not in PROXY_HOSTS):
        raise HTTPException(400, "Imagen disponible directamente en la fuente original")
    async with media_locks.setdefault(identifier, asyncio.Lock()):
        cached = media_cache.get(identifier)
        if cached and time.time()-cached[0] < item.get("refresh_seconds", 90):
            content, kind = cached[1:]
        else:
            try:
                if txdot:
                    data=json.loads(await service.http.text(item["media_url"],limit=4_000_000,attempts=1))
                    content=base64.b64decode(data["snippet"],validate=True)
                    if not content.startswith(b"\xff\xd8"):
                        raise ValueError("JPEG de TxDOT no válido")
                    kind="image/jpeg"
                else:
                    content, kind = await service.http.media(item["media_url"], PROXY_HOSTS)
                if not kind.startswith("image/"):
                    raise ValueError("El medio no es una imagen")
                if len(media_cache) > 64:
                    media_cache.pop(next(iter(media_cache)))
                media_cache[identifier] = (time.time(), content, kind)
            except Exception as exc:
                raise HTTPException(502, f"Imagen no disponible: {str(exc)[:200]}")
    return Response(content, media_type=kind, headers={"Cache-Control": "no-store"})
