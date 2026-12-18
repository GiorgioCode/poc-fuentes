import asyncio
import time

from .catalog import BY_ID, LAYERS
from .atlas import ADAPTERS as EXTRA, LOCAL, REGIONAL
from .cameras import cctv
from . import camera_index
from .core import Upstream, iso, log, read_cache, write_cache
from .providers import ADAPTERS
from .intelligence import ADAPTERS as INTELLIGENCE_ADAPTERS
from .airtraffic import AirTraffic
from .marine import vessels
from .news_topics import annotate_topics

async def regional_cameras(http):
    payload = await cctv(http, regional_only=True)
    seen = camera_index.media_ids()
    features = payload['data']['features']
    features[:] = [f for f in features if camera_index.media_id(f["properties"]["media_url"]) not in seen]
    payload["index_version"] = camera_index.manifest()["version"]
    return payload


ADAPTERS["cctv"] = regional_cameras
ADAPTERS.update(INTELLIGENCE_ADAPTERS)
ADAPTERS['vessels'] = vessels
ADAPTERS.update(EXTRA)


class LayerService:
    def __init__(self, upstream=None):
        self.http = upstream or Upstream()
        self.airtraffic = AirTraffic(self.http, 'adsb_fi')
        self.airtraffic_providers = {'adsb_fi': self.airtraffic, 'adsb_lol': AirTraffic(self.http, 'adsb_lol')}
        self.locks = {key: asyncio.Lock() for key in BY_ID}
        self.memory = {}

    def snapshot(self, key):
        if key not in self.memory:
            self.memory[key] = {} if key in LOCAL or key in REGIONAL else read_cache("layer-"+key) or {}
            if key == "cctv" and self.memory[key].get("payload",{}).get("index_version") != camera_index.manifest()["version"]:
                self.memory[key] = {}
            if key == "modis" and not self.memory[key].get("payload", {}).get("raster", {}).get("products"):
                self.memory[key] = {}
            if key == "seamarks" and not {"raster", "vector"} <= self.memory[key].get("payload", {}).keys():
                self.memory[key] = {}  # Discard older single-source descriptors.
        return self.memory[key]

    def metadata(self, key):
        if key == 'aircraft':
            return self.airtraffic.metadata()
        layer, snapshot = BY_ID[key], self.snapshot(key)
        has_data = "payload" in snapshot
        age = time.time() - snapshot.get("success_ts", 0)
        stale = has_data and (age > layer["interval"] * 2 or bool(snapshot.get("error")))
        state = "unavailable" if snapshot.get("error") and not has_data else "not_loaded"
        if has_data:
            payload = snapshot["payload"]
            count = len(payload.get("data", {}).get("features", [])) if "data" in payload else len(payload['items']) if 'items' in payload else None
            state = "stale" if stale else "partial" if payload.get("partial") else "empty" if count == 0 and not payload.get('summary') else "ready"
        else:
            count = None
        return {**layer, "state": state, "stale": stale, "count": count,
            "fetched_at": snapshot.get("fetched_at"), "attempted_at": snapshot.get("attempted_at"),
            "error": snapshot.get("error"), "retry_at": iso(snapshot["attempt_ts"]+layer["interval"]) if snapshot.get("attempt_ts") else None}

    async def get(self, key, **context):
        if key not in BY_ID:
            raise KeyError(key)
        if key == 'aircraft':
            provider = context.pop('provider', 'adsb_fi')
            return await self.airtraffic_providers[provider].get(**context)
        async with self.locks[key]:
            previous = self.snapshot(key)
            if key in REGIONAL:
                context = dict(lat=round(context.get("lat", -34.6), 4), lon=round(context.get("lon", -58.4), 4))
                if previous.get("area") != context:
                    previous = {"area": context}
            if time.time() - previous.get("attempt_ts", 0) >= BY_ID[key]["interval"]:
                snapshot = {**previous, "attempt_ts": time.time(), "attempted_at": iso()}
                try:
                    payload = await ADAPTERS[key](self.http, **context)
                    if key in REGIONAL:
                        payload["area"] = context
                    snapshot.update(payload=payload, success_ts=time.time(), fetched_at=iso(), error=None)
                except Exception as exc:
                    snapshot["error"] = str(exc)[:1500] or type(exc).__name__
                    log.warning("Fuente %s: %s", key, snapshot["error"])
                self.memory[key] = snapshot
                if key not in LOCAL and key not in REGIONAL:
                    write_cache("layer-"+key, snapshot)
            payload = self.snapshot(key).get('payload', {})
            if key == 'gdelt':
                annotate_topics(payload)
            return {"layer": self.metadata(key), **payload}

    def catalog(self):
        return [self.metadata(r["id"]) for r in LAYERS]

    async def find(self, layer, identifier):
        payload = await self.get(layer)
        return next((r["properties"] for r in payload.get("data", {}).get("features", []) if str(r["properties"].get("id")) == identifier), None)
