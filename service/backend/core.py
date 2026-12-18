"""Shared normalization, disk cache, bounded HTTP and source diagnostics."""
from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import json
import logging
import math
import os
import socket
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import httpx

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(os.environ.get("CAPAS_CACHE_DIR", ROOT / ".cache"))
log = logging.getLogger("capas")


def iso(value=None):
    if value is None:
        return datetime.now(timezone.utc).isoformat()
    try:
        if isinstance(value, (int, float)):
            value = datetime.fromtimestamp(value / 1000 if value > 1e11 else value, timezone.utc)
        elif isinstance(value, str):
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat()
    except (ValueError, TypeError, OverflowError, AttributeError, OSError):
        return None


def number(value):
    if value is None or isinstance(value, bool):
        raise ValueError("Número ausente")
    n = float(value)
    if not math.isfinite(n):
        raise ValueError("Número no finito")
    return n


def feature(identifier, lon, lat, props):
    try:
        lon, lat = number(lon), number(lat)
        if not -180 <= lon <= 180 or not -90 <= lat <= 90:
            return None
        return {"type": "Feature", "id": str(identifier), "geometry": {
            "type": "Point", "coordinates": [lon, lat]}, "properties": {
                "id": str(identifier), **props}}
    except (TypeError, ValueError):
        return None


def collection(features):
    return {"type": "FeatureCollection", "features": [f for f in features if f is not None]}


def valid_polygon(geometry):
    if not isinstance(geometry, dict) or geometry.get("type") not in ("Polygon", "MultiPolygon"):
        return False
    try:
        polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        if not polygons:
            return False
        for polygon in polygons:
            if not polygon:
                return False
            for ring in polygon:
                if len(ring) < 4 or ring[0][:2] != ring[-1][:2]:
                    return False
                for p in ring:
                    if not (-180 <= number(p[0]) <= 180 and -90 <= number(p[1]) <= 90):
                        return False
        return True
    except (KeyError, ValueError, TypeError, IndexError):
        return False


def public_url(url):
    """Syntactic browser URL check; backend media additionally resolves hosts."""
    try:
        p = urlparse(str(url))
        if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password:
            return None
        host = p.hostname.lower()
        if host == "localhost" or host.endswith((".local", ".localhost", ".internal")) or "." not in host:
            return None
        try:
            if not ipaddress.ip_address(host).is_global:
                return None
        except ValueError:
            pass
        _ = p.port  # reject invalid ports
        return p.geturl()
    except ValueError:
        return None


def read_cache(key):
    try:
        return json.loads((CACHE_DIR / f"{key}.json").read_text())
    except (OSError, ValueError):
        return None


def write_cache(key, value):
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    target = CACHE_DIR / f"{key}.json"
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False))
    temp.replace(target)


class Upstream:
    def __init__(self):
        self.client = httpx.AsyncClient(timeout=httpx.Timeout(20, connect=8), follow_redirects=False,
            trust_env=False, headers={"User-Agent": "CapasExternasPoC/0.1 (local research)", "Accept": "application/json,*/*"})
        self.semaphore = asyncio.Semaphore(4)
        self.overpass = asyncio.Lock()
        self.locks: dict[str, asyncio.Lock] = {}

    async def close(self):
        await self.client.aclose()

    async def text(self, url, ttl=0, limit=25_000_000, headers=None, attempts=2):
        key = "raw-" + hashlib.sha256(url.encode()).hexdigest()
        async with self.locks.setdefault(key, asyncio.Lock()):
            old = read_cache(key) if ttl else None
            if old and time.time() - old["attempt"] < ttl:
                if old.get("error"):
                    raise ValueError(old["error"])
                return old["body"]
            # Persist attempts as well as successes, including across restarts.
            # In particular: never retry a CelesTrak request within 24 hours.
            try:
                async with self.semaphore:
                    tries = 1 if ttl >= 86400 else attempts
                    for attempt in range(tries):
                        try:
                            async with self.client.stream("GET", url, headers=headers) as response:
                                response.raise_for_status()
                                chunks, size = [], 0
                                async for chunk in response.aiter_bytes():
                                    size += len(chunk)
                                    if size > limit:
                                        raise ValueError("Respuesta excede el tamaño permitido")
                                    chunks.append(chunk)
                                body = b"".join(chunks).decode("utf-8-sig", errors="replace")
                            if ttl:
                                write_cache(key, {"attempt": time.time(), "body": body})
                            return body
                        except (httpx.TransportError, httpx.HTTPStatusError) as exc:
                            if attempt+1 >= tries or (isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code < 500):
                                raise
                            await asyncio.sleep(1)
            except Exception as exc:
                if ttl:
                    write_cache(key, {"attempt": time.time(), "error": str(exc)[:500]})
                raise
        raise RuntimeError("Sin respuesta")

    async def json(self, url, ttl=0, headers=None, attempts=2):
        return json.loads(await self.text(url, ttl, headers=headers, attempts=attempts))

    async def binary(self, url, limit=5_000_000, headers=None):
        async with self.semaphore:
            async with self.client.stream("GET", url, headers=headers) as response:
                response.raise_for_status()
                chunks, size = [], 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > limit:
                        raise ValueError("Archivo excede el tamaño permitido")
                    chunks.append(chunk)
                return b''.join(chunks)

    async def media(self, url, allowed_hosts, limit=12_000_000):
        p = urlparse(url)
        if not public_url(url) or p.scheme != "https" or p.hostname not in allowed_hosts or p.port not in (None, 443):
            raise ValueError("Destino de medios no autorizado")
        addresses = await asyncio.get_running_loop().getaddrinfo(p.hostname, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
            raise ValueError("Destino de red no público")
        async with self.semaphore:
            async with self.client.stream("GET", url) as r:
                r.raise_for_status()  # redirects deliberately disallowed
                kind = r.headers.get("content-type", "").split(";")[0]
                if kind not in ("image/jpeg", "image/png", "image/webp", "image/gif", "audio/mp4", "audio/mpeg", "audio/aac", "audio/ogg", "audio/wav", "video/mp4", "application/octet-stream"):
                    raise ValueError("El proveedor no devolvió imagen o audio")
                chunks, size = [], 0
                async for chunk in r.aiter_bytes():
                    size += len(chunk)
                    if size > limit:
                        raise ValueError("Medio demasiado grande")
                    chunks.append(chunk)
                return b"".join(chunks), kind
