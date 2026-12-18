"""Connect two public KiwiSDR streams to Atlas's local receiver."""
import asyncio
import ipaddress
import hmac
import math
import re
import socket
import ssl
from collections import OrderedDict
import time
from urllib.parse import urlsplit, urlunsplit

import httpx
from fastapi import WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, ValidationError, model_validator
from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus, WebSocketException

from .core import public_url
from .config import setting

MODES = {"am", "amn", "sam", "lsb", "usb", "cw", "cwn", "nbfm"}
SESSIONS = asyncio.Semaphore(4)
LISTENER_NAMES = {"22352.proxy.kiwisdr.com": "112233"}
PROXY = re.compile(r"([a-z0-9][a-z0-9-]{0,62})\.(proxy2?)\.kiwisdr\.com")
PROXY_DELAYS = ()
CHECKS = asyncio.Semaphore(3)
# Bounded, in-memory observations. Never keep audio or reserve channels to test capacity.
STATUS = OrderedDict()
AUDIO = OrderedDict()
ROUTE_FAILURES = {}
CHECK_LOCKS = [asyncio.Lock() for _ in range(32)]


def remember(cache, key, value):
    cache[key] = value
    cache.move_to_end(key)
    if len(cache) > 1500:
        cache.popitem(last=False)


def recent_audio(url):
    return time.monotonic() - AUDIO.get(url, -math.inf) < 600


def route_key(endpoint):
    proxy = PROXY.fullmatch(endpoint.hostname or "")
    return (proxy[2], endpoint.scheme, endpoint.port) if proxy else None


def route_down(endpoint):
    key = route_key(endpoint)
    if not key:
        return False
    recent = {host for host, at in ROUTE_FAILURES.get(key, {}).items() if time.monotonic()-at < 60}
    return len(recent) >= 2


def record_route(endpoint, ok):
    key = route_key(endpoint)
    if not key:
        return
    if ok:
        ROUTE_FAILURES.pop(key, None)
    else:
        ROUTE_FAILURES.setdefault(key, {})[endpoint.hostname] = time.monotonic()


class ReceiverError(Exception):
    """A public message that is safe to show in the receiver window."""

    def __init__(self, message, retry=False, state="unreachable"):
        super().__init__(message)
        self.retry = retry
        self.state = state


class Tuning(BaseModel):
    freq: float = Field(7100, ge=0, le=2000000, allow_inf_nan=False)
    mode: str = "lsb"
    low: int = Field(-2700, ge=-6000, le=6000)
    high: int = Field(-300, ge=-6000, le=6000)
    zoom: int = Field(8, ge=0, le=14)
    centre: float | None = Field(None, ge=0, le=2000000, allow_inf_nan=False)
    agc: bool = True
    gain: int = Field(50, ge=0, le=120)
    squelch: int = Field(0, ge=0, le=99)
    blanker: bool = False

    @model_validator(mode="after")
    def validate_mode(self):
        if self.mode not in MODES or self.low >= self.high:
            raise ValueError("Modo o filtro inválido")
        return self


def receiver_endpoint(url):
    if not public_url(url):
        raise ReceiverError("Dirección KiwiSDR inválida.")
    endpoint = urlsplit(url)
    proxy = PROXY.fullmatch(endpoint.hostname or "")
    if proxy and endpoint.scheme == "http" and endpoint.port in (None, 80, 8073):
        # Follow KiwiSDR's proxy_frpc_setup and open_websocket rules. The
        # station label never changes and no arbitrary redirect is followed.
        label, server = proxy.groups()
        if re.fullmatch(r"21[0-9]{3}", label):
            server = "proxy2"
        endpoint = endpoint._replace(netloc=f"{label}.{server}.kiwisdr.com:8073")
    return endpoint


async def addresses(url):
    return await resolve_public(receiver_endpoint(url))


async def resolve_public(endpoint):
    port = endpoint.port or (443 if endpoint.scheme == "https" else 80)
    try:
        records = await asyncio.wait_for(asyncio.get_running_loop().getaddrinfo(
            endpoint.hostname, port, type=socket.SOCK_STREAM), 5)
    except (socket.gaierror, TimeoutError) as exc:
        raise ReceiverError("DNS: no se pudo resolver el nombre del receptor.", retry=True) from exc
    if not records or any(not ipaddress.ip_address(record[4][0]).is_global for record in records):
        raise ReceiverError("El receptor debe resolver a una dirección pública.")
    return endpoint, records


class PinnedConnect(connect):
    """Only connect to a previously verified IP, with the original Host and TLS name."""

    def process_redirect(self, exc):
        return exc


async def dial(records, uri):
    # Let the WebSocket transport own its socket for its entire lifetime.
    # Closing it separately during cancellation can leave a stale asyncio FD.
    last_error = OSError("No se pudo conectar al receptor")
    for _, _, _, _, address in records[:4]:
        try:
            return await PinnedConnect(uri, host=address[0], port=address[1], proxy=None,
                                       open_timeout=6, close_timeout=1, ping_interval=None,
                                       compression=None, max_size=256_000, max_queue=8)
        except OSError as exc:
            last_error = exc
    raise last_error


async def public_status(endpoint, records):
    """Try the resolved public addresses without following arbitrary redirects."""
    url = httpx.URL(endpoint._replace(path=endpoint.path.rstrip("/") + "/status",
                                     query="", fragment="").geturl())
    async with httpx.AsyncClient(trust_env=False, timeout=2.5) as client:
        for _, _, _, _, address in records[:3]:
            try:
                async with client.stream("GET", url.copy_with(host=address[0]),
                                         headers={"Host":url.netloc.decode(), "Accept-Encoding":"identity"},
                                         extensions={"sni_hostname":url.raw_host.decode()}) as response:
                    if response.status_code != 200:
                        return {"http":response.status_code}
                    body = bytearray()
                    async for chunk in response.aiter_raw():
                        if len(body) + len(chunk) > 16384:
                            return {}
                        body.extend(chunk)
                fields = {}
                for line in body.decode("utf-8", "replace").splitlines():
                    name, _, value = line.partition("=")
                    if name in ("status", "offline", "users", "users_max", "ext_api", "bands"):
                        fields[name] = value.strip()
                return fields
            except (httpx.HTTPError, OSError):
                continue
    return {"network":True}


async def inspect_station(item, *, interactive=False, resolved=None):
    """Cache capacity briefly. Interactive sessions always resolve their own pinned IPs."""
    url = item["receiver_url"]
    endpoint = receiver_endpoint(url)
    if not interactive and route_down(endpoint):
        return {"network":True}
    async with CHECK_LOCKS[hash(url) % len(CHECK_LOCKS)]:
        cached = STATUS.get(url)
        if cached and time.monotonic()-cached[0] < (5 if interactive else 60):
            return cached[1]
        started = time.monotonic()
        async with CHECKS:
            try:
                async with asyncio.timeout(5):
                    endpoint, records = resolved or await addresses(url)
                    info = await public_status(endpoint, records)
                    # Only try the exact directory URL when the canonical proxy is unreachable.
                    # Never switch after a policy rejection or follow user-controlled redirects.
                    original = urlsplit(public_url(url))
                    if info.get("network") and route_key(endpoint) and original.netloc != endpoint.netloc:
                        original, other = await resolve_public(original)
                        reply = await public_status(original, other)
                        if reply.get("status"):
                            info = {**reply, "original": True}
            except ReceiverError:
                if interactive:
                    raise
                info = {"dns":True}
            except (TimeoutError, OSError):
                info = {"network":True}
        if info.get("network"):
            record_route(endpoint, False)
        elif info.get("status"):
            record_route(endpoint, True)
        info = {**info, "latency":round(1000*(time.monotonic()-started))}
        remember(STATUS, url, (time.monotonic(), info))
        return info


def capacity(info, item):
    try:
        used, total = int(info["users"]), int(info["users_max"])
        if used < 0 or total <= 0:
            return None
        free = max(0, total-used)
        limit = info.get("ext_api", item.get("ext_api"))
        return min(free, max(0, int(limit))) if limit is not None else free
    except (KeyError, ValueError, TypeError):
        return None


def station_state(item, info):
    free = capacity(info, item)
    if info.get("http") in (401,403):
        state = "restricted"
    elif info.get("offline") == "yes" or info.get("status", "active") != "active":
        state = "offline"
    elif str(info.get("ext_api", item.get("ext_api"))) == "0":
        state = "restricted"
    elif full(info):
        state = "busy"
    elif info.get("network") or info.get("dns"):
        state = "unreachable"
    elif recent_audio(item["receiver_url"]):
        state = "audio"
    elif info.get("status") == "active" and free and info.get("ext_api", item.get("ext_api")) is not None:
        state = "available"
    else:
        state = "unknown"
    return {"state":state,"free":free,"latency":info.get("latency")}


def covers(bands, freq):
    match = re.fullmatch(r"(\d+)-(\d+)", str(bands))
    return not match or freq is None or int(match[1]) <= freq*1000 <= int(match[2])


def full(info):
    try:
        return int(info["users"]) >= int(info["users_max"]) > 0
    except (KeyError, TypeError, ValueError):
        return False


def check_availability(info):
    if info.get("http") in (401,403):
        raise ReceiverError("El operador restringe el acceso.", state="restricted")
    if info.get("http") == 429:
        raise ReceiverError("El operador limitó los intentos. Esperá antes de volver a conectar.", state="unknown")
    if info.get("offline") == "yes" or info.get("status", "active") != "active":
        raise ReceiverError("Receptor fuera de servicio.", state="offline")
    if str(info.get("ext_api")) == "0":
        raise ReceiverError("El operador no ofrece canales para aplicaciones externas.", state="restricted")
    if full(info):
        raise ReceiverError(f"Receptor ocupado ({info['users']}/{info['users_max']}).", retry=True, state="busy")


async def nearby_receivers(features, identifier, freq=None):
    """Check reported capacity on demand, without reserving any audio channels."""
    origin = next((f for f in features if f["id"] == identifier), None)
    if not origin:
        return None
    lon, lat = map(math.radians, origin["geometry"]["coordinates"])

    def distance(feature):
        x, y = map(math.radians, feature["geometry"]["coordinates"])
        a = math.sin((y-lat)/2)**2 + math.cos(y)*math.cos(lat)*math.sin((x-lon)/2)**2
        return 12742 * math.asin(math.sqrt(min(1, a)))

    async def check(feature):
        props = feature["properties"]
        info = await inspect_station(props)
        status = station_state(props, info)
        if status["state"] not in ("available","audio") or not status["free"]:
            return None
        if not covers(info.get("bands", props.get("bands")), freq):
            return None
        return {"id":feature["id"], "name":props["name"], "location":props.get("location"),
                "distance":round(distance(feature)), **status}

    candidates = []
    routes = {}
    def priority(feature):
        props = feature["properties"]
        url = props["receiver_url"]
        # Prefer recent reception, then local direct stations before shared proxies.
        return (not recent_audio(url), distance(feature) + (1800 if route_key(receiver_endpoint(url)) else 0))

    for feature in sorted(features, key=priority):
        props = feature["properties"]
        if feature["id"] == identifier or str(props.get("ext_api")) == "0":
            continue
        if not covers(props.get("bands"), freq) or route_down(receiver_endpoint(props["receiver_url"])):
            continue
        # Keep a failing shared proxy from monopolising the whole shortlist.
        host = receiver_endpoint(props["receiver_url"]).hostname
        proxy = PROXY.fullmatch(host)
        route = proxy[2] if proxy else host
        if routes.get(route, 0) >= 2:
            continue
        routes[route] = routes.get(route, 0) + 1
        candidates.append(feature)
        if len(candidates) == 5:
            break
    results = await asyncio.gather(*(check(f) for f in candidates))
    return sorted((result for result in results if result),
                  key=lambda r:(r["state"]!="audio",r["distance"],-r["free"],r["latency"]))


def websocket_url(endpoint, stamp, channel):
    return urlunsplit(("wss" if endpoint.scheme == "https" else "ws", endpoint.netloc,
                       endpoint.path.rstrip("/") + f"/{stamp}/{channel}", "", ""))


class Receiver:
    def __init__(self, browser):
        self.browser = browser
        self.tuning = Tuning()
        self.bandwidth = 30000
        self.offset = 0
        self.channels = {}
        self.send_lock = asyncio.Lock()
        self.settings_lock = asyncio.Lock()
        self.previous = {}
        self.audio_ready = asyncio.Event()
        self.rate = None
        self.receiver_url = ""

    async def send(self, message):
        async with self.send_lock:
            if isinstance(message, bytes):
                await asyncio.wait_for(self.browser.send_bytes(message), 5)
            else:
                await asyncio.wait_for(self.browser.send_json(message), 5)

    async def apply(self, channel):
        async with self.settings_lock:
            stream = self.channels.get(channel)
            if not stream:
                return
            t = self.tuning
            freq = max(0, min(self.bandwidth, t.freq - self.offset))
            if channel == "SND":
                settings = (
                    f"SET mod={t.mode} low_cut={t.low} high_cut={t.high} freq={freq:.3f}",
                    f"SET agc={int(t.agc)} hang=0 thresh=-100 slope=6 decay=1000 manGain={t.gain}",
                    f"SET squelch={t.squelch} max=0",
                    f"SET nb type=0 en={int(t.blanker)}",
                )
            else:
                span = self.bandwidth / (2**t.zoom)
                centre = freq if t.centre is None else t.centre - self.offset
                centre = min(self.bandwidth - span/2, max(span/2, centre))
                settings = (f"SET zoom={t.zoom} cf={centre:.3f}",)
            previous = self.previous.get(channel, ())
            for i, command in enumerate(settings):
                if i >= len(previous) or command != previous[i]:
                    await stream.send(command)
            self.previous[channel] = settings
            if channel == "SND":
                await self.send({"freq": round(freq+self.offset, 3), "min": self.offset, "max": self.offset+self.bandwidth})

    async def controls(self):
        while True:
            raw = await self.browser.receive_text()
            try:
                if len(raw) > 1000:
                    raise ValueError("Mensaje demasiado largo")
                self.tuning = Tuning.model_validate_json(raw)
            except (ValueError, ValidationError):
                await self.send({"warning":"Parámetros de sintonía inválidos."})
                continue
            for channel in tuple(self.channels):
                try:
                    await self.apply(channel)
                except (OSError, WebSocketException):
                    if channel == "SND":
                        raise
                    # A concurrent waterfall disconnect must not interrupt audio.

    async def message(self, channel, stream, frame):
        params = {}
        for item in frame[3:].decode("ascii", "ignore").split():
            key, _, value = item.partition("=")
            params[key] = value
        if "too_busy" in params or "monitor" in params:
            raise ReceiverError("Receptor ocupado. No hay canales públicos libres.", retry=True, state="busy")
        for key, message in {
            "down":"Receptor fuera de servicio.",
            "redirect":"El receptor redirige a otro servidor.",
            "ip_limit":"El receptor alcanzó su límite de tiempo.",
            "inactivity_timeout":"El receptor cerró la sesión por inactividad.",
        }.items():
            if key in params:
                raise ReceiverError(message, state="offline" if key=="down" else "restricted")
        badp = params.get("badp", "0")
        if badp != "0":
            raise ReceiverError({
                "2": "El receptor todavía se está iniciando.",
                "3": "El receptor no admite conexiones desde esta dirección.",
                "5": "El operador permite una sola conexión por IP.",
                "6": "El receptor está actualizando su base de datos.",
            }.get(badp, "El receptor pide contraseña o no tiene canales públicos libres."), retry=badp in ("2", "6"), state="restricted" if badp in ("3","5") else "unknown")
        if "bandwidth" in params:
            bandwidth = float(params["bandwidth"]) / 1000
            if math.isfinite(bandwidth) and 0 < bandwidth <= 200000:
                self.bandwidth = bandwidth
        if "freq_offset" in params or "foff" in params:
            offset = float(params.get("freq_offset", params.get("foff", "0")))
            if math.isfinite(offset):
                self.offset = offset
        if channel == "SND" and "audio_rate" in params:
            await stream.send(f"SET AR OK in={int(float(params['audio_rate']))} out=44100")
        if channel == "SND" and "sample_rate" in params:
            rate = int(float(params["sample_rate"]))
            if not 4000 <= rate <= 48000:
                raise ReceiverError("Tasa de audio incompatible.")
            await stream.send("SET compression=0")
            await stream.send("SET nb algo=1")
            await stream.send("SET nb type=0 param=0 pval=100")
            await stream.send("SET nb type=0 param=1 pval=50")
            self.channels[channel] = stream
            self.rate = rate
            await self.apply(channel)
        elif channel == "SND" and channel in self.channels and params.keys() & {"bandwidth", "foff", "freq_offset"}:
            await self.apply(channel)
        if channel == "W/F" and channel not in self.channels and ("wf_setup" in params or "wf_fft_size" in params):
            await stream.send("SET wf_comp=0")
            await stream.send("SET maxdb=-10 mindb=-130")
            await stream.send("SET wf_speed=3")
            self.channels[channel] = stream
            await self.apply(channel)
        if channel == "W/F" and "wf_cal" in params:
            await self.send({"wfCal":int(params["wf_cal"])})

    async def open_socket(self, endpoint, records, stamp, channel):
        proxy = PROXY.fullmatch(endpoint.hostname or "")
        delays = PROXY_DELAYS if proxy else (2,)
        for attempt in range(len(delays) + 1):
            try:
                async with asyncio.timeout(9):
                    upstream = await dial(records, websocket_url(endpoint, stamp, channel))
                record_route(endpoint, True)
                return upstream
            except ssl.SSLError as exc:
                raise ReceiverError("TLS: no se pudo validar la conexión segura con el receptor.") from exc
            except OSError as exc:
                record_route(endpoint, False)
                host = "El proxy de KiwiSDR" if proxy else "El receptor"
                reason = "rechazó la conexión" if isinstance(exc, ConnectionRefusedError) else "no respondió"
                if attempt == len(delays):
                    raise ReceiverError(f"{host} {reason}.", retry=True) from exc
                delay = delays[attempt]
                if channel == "SND":
                    await self.send({"status": f"{host} {reason}. Reintento en {delay} s…"})
                await asyncio.sleep(delay)

    async def stream(self, endpoint, records, stamp, channel):
        upstream = await self.open_socket(endpoint, records, stamp, channel)
        try:
            if channel == "SND":
                await self.send({"status": "Esperando audio del receptor…"})
            await upstream.send("SET auth t=kiwi p=")
            listener = LISTENER_NAMES.get(endpoint.hostname, "PoC%20-%20Fuentes")
            await upstream.send(f"SET ident_user={listener}")
            keepalive = 0.0
            deadline = time.monotonic() + 15
            announced = None
            while True:
                # Status traffic alone doesn't prove a working audio or RF stream.
                try:
                    frame = await asyncio.wait_for(upstream.recv(), deadline - time.monotonic())
                except TimeoutError as exc:
                    raise ReceiverError("El receptor dejó de enviar audio." if announced else
                                        "El receptor abrió la sesión, pero no envió audio.", retry=True) from exc
                if isinstance(frame, str):
                    frame = frame.encode()
                if frame.startswith(b"MSG"):
                    await self.message(channel, upstream, frame)
                elif channel in self.channels and (
                    (channel == "SND" and frame.startswith(b"SND") and len(frame)>10 and len(frame)%2 == 0 and not frame[3]&0x18)
                    or (channel == "W/F" and frame.startswith(b"W/F") and len(frame)==1040)
                ):
                    deadline = time.monotonic() + 12
                    if channel == "SND" and announced != self.rate:
                        announced = self.rate
                        await self.send({"rate": self.rate})
                        remember(AUDIO, self.receiver_url, time.monotonic())
                        self.audio_ready.set()
                    elif channel == "W/F" and not announced:
                        announced = True
                        await self.send({"spectrum": True})
                    await self.send(frame)
                if time.monotonic() >= keepalive:
                    await upstream.send("SET keepalive")
                    keepalive = time.monotonic() + 3
        finally:
            self.channels.pop(channel, None)
            await upstream.close()

    async def waterfall(self, endpoint, records, stamp):
        # The SND task owns the initial timeout and cancels this task on failure.
        await self.audio_ready.wait()
        try:
            await self.stream(endpoint, records, stamp, "W/F")
        except (ReceiverError, ValueError, OSError, WebSocketException):
            await self.send({"spectrum":False,
                             "warning":"Sin cascada remota. El audio sigue activo."})

    async def audio(self, item):
        self.receiver_url = item["receiver_url"]
        await self.send({"status":"Resolviendo la dirección del receptor…"})
        endpoint, records = await addresses(self.receiver_url)
        await self.send({"status":"Comprobando canales disponibles…"})
        info = await inspect_station(item, interactive=True, resolved=(endpoint,records))
        if info.get("original"):
            endpoint, records = await resolve_public(urlsplit(self.receiver_url))
        if str(item.get("ext_api")) == "0" and not str(info.get("ext_api", "")).isdigit():
            raise ReceiverError("Según el directorio, el operador solo ofrece su visor original.", state="restricted")
        check_availability(info)
        # Some web front ends omit /status. The public audio handshake is decisive.
        await self.send({"status":"Abriendo el canal de audio WebSocket…"})
        stamp = time.time_ns() // 1_000_000
        waterfall = asyncio.create_task(self.waterfall(endpoint, records, stamp))
        try:
            await self.stream(endpoint, records, stamp, "SND")
        except InvalidStatus as exc:
            code = exc.response.status_code
            if 300 <= code < 400:
                raise ReceiverError("El operador redirige la sesión.") from exc
            if code == 429:
                raise ReceiverError("El operador limitó la cantidad de intentos. Esperá antes de volver a conectar.") from exc
            if code in (401, 403):
                raise ReceiverError("El operador restringe el acceso.", state="restricted") from exc
            raise ReceiverError(f"El servidor rechazó la sesión de audio (HTTP {code}).",
                                retry=code in (502, 503, 504)) from exc
        except (TimeoutError, WebSocketException) as exc:
            if self.audio_ready.is_set():
                raise ReceiverError("Se interrumpió la recepción de audio.", retry=True) from exc
            raise ReceiverError("WebSocket cerrado antes de recibir audio.", retry=True) from exc
        finally:
            STATUS.pop(self.receiver_url, None)
            waterfall.cancel()
            await asyncio.gather(waterfall, return_exceptions=True)


async def receive(browser: WebSocket, identifier, lookup):
    origin = browser.headers.get("origin", "")
    allowed = setting("ATLAS_WEB_ORIGINS", "http://127.0.0.1:3000,http://localhost:3000")
    if not origin or origin not in {url.strip().rstrip("/") for url in allowed.split(",")}:
        await browser.close(code=1008)
        return
    protocols = [value.strip() for value in browser.headers.get("sec-websocket-protocol", "").split(",")]
    ticket = re.fullmatch(r"([0-9]{10})\.([a-f0-9]{64})", protocols[1]) if len(protocols) == 2 and protocols[0] == "atlas" else None
    secret = setting("ATLAS_SERVICE_SECRET")
    if not ticket or len(secret) < 32 or not 0 < int(ticket[1]) - time.time() <= 60:
        await browser.close(code=1008)
        return
    expected = hmac.digest(secret.encode(), f"radio:{identifier}:{ticket[1]}".encode(), "sha256").hex()
    if not hmac.compare_digest(ticket[2], expected):
        await browser.close(code=1008)
        return
    await browser.accept(subprotocol="atlas")
    if SESSIONS.locked():
        await browser.send_json({"error":"Límite de cuatro receptores simultáneos."})
        await browser.close()
        return
    async with SESSIONS:
        tasks = []
        try:
            item = await lookup(identifier)
            if not item:
                raise ReceiverError("Receptor no registrado.")
            state = Receiver(browser)
            raw = await asyncio.wait_for(browser.receive_text(), 8)
            if len(raw)>1000:
                raise ReceiverError("Configuración de sintonía demasiado larga.")
            state.tuning = Tuning.model_validate_json(raw)
            tasks = [asyncio.create_task(state.controls()), asyncio.create_task(state.audio(item))]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except WebSocketDisconnect:
            pass
        except (ReceiverError, ValueError, OSError, WebSocketException) as exc:
            retry = False
            feedback = {}
            if isinstance(exc, ReceiverError):
                if tasks:
                    feedback = {"station":exc.state,"alternatives":True}
                error, retry = str(exc), exc.retry
            elif isinstance(exc, socket.gaierror):
                error, retry = "No se pudo resolver el nombre del receptor.", True
            elif isinstance(exc, ValidationError):
                error = "Configuración de sintonía incorrecta."
            elif isinstance(exc, (OSError, WebSocketException)):
                error, retry = "Se interrumpió la conexión con el receptor.", True
            else:
                error = "El receptor devolvió una respuesta incompatible."
            try:
                await browser.send_json({"error":error, "retry":retry, **feedback})
            except (WebSocketDisconnect,RuntimeError):
                pass
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            try:
                await browser.close()
            except (RuntimeError, WebSocketDisconnect):
                pass
