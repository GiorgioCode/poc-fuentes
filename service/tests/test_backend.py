import asyncio
import json
import math
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import core
from backend.astronomy import night_polygon, satellite_positions
from backend.cameras import parse_caltrans, parse_dgt, parse_madrid
from backend.core import Upstream, collection, feature, iso, public_url, valid_polygon
from backend.providers import parse_kiwi
from backend.service import ADAPTERS, LayerService


@pytest.fixture(autouse=True)
def isolated_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(core, "CACHE_DIR", tmp_path)


def test_geographic_validation_and_dates():
    assert feature("zero", 0, 0, {})["geometry"]["coordinates"] == [0, 0]
    for lon, lat in [(181, 0), (0, 91), (None, 0), (float("nan"), 0), (False, 0), (0, "bad")]:
        assert feature("bad", lon, lat, {}) is None
    assert iso(0).startswith("1970-01-01")
    assert iso(1700000000000) == iso(1700000000)
    assert iso("broken") is None
    assert not valid_polygon({"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [2, 0]]]})
    assert not valid_polygon({"type": "Polygon", "coordinates": [[[0, 0], [1, 91], [2, 0], [0, 0]]]})


@pytest.mark.parametrize("url", ["javascript:alert(1)", "file:///etc/passwd", "http://127.0.0.1/a", "http://169.254.169.254/", "http://[::1]/", "http://router.local/", "https://user:pass@example.org/", "http://localhost/", "https://example.org:bad/"])
def test_reject_non_public_urls(url):
    assert public_url(url) is None


def contains(ring, x, y):
    inside = False
    for a, b in zip(ring, ring[1:]):
        if (a[1] > y) != (b[1] > y) and x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:
            inside = not inside
    return inside


@pytest.mark.parametrize("month,day", [(3, 20), (6, 21), (9, 22), (12, 21)])
def test_terminator_day_night_and_antimeridian(month, day):
    result = night_polygon(datetime(2026, month, day, 12, tzinfo=timezone.utc))
    geom = result["features"][0]["geometry"]
    assert valid_polygon(geom)
    ring = geom["coordinates"][0]
    assert not contains(ring, 0, 0)  # noon near Greenwich
    assert contains(ring, 179, 0)  # midnight near antimeridian
    assert contains(ring, -179, 0)
    assert all(math.isfinite(x) for p in ring for x in p)


def test_omm_six_digit_identifier_and_orbit():
    # Synthetic test orbit only; never shipped as application telemetry.
    fields = dict(OBJECT_NAME="TEST FIXTURE", OBJECT_ID="2026-001A", EPOCH="2026-11-20T12:00:00.000000",
        MEAN_MOTION=15.49, ECCENTRICITY=.0005, INCLINATION=51.64, RA_OF_ASC_NODE=220., ARG_OF_PERICENTER=20.,
        MEAN_ANOMALY=30., EPHEMERIS_TYPE=0, CLASSIFICATION_TYPE="U", NORAD_CAT_ID=100001, ELEMENT_SET_NO=999,
        REV_AT_EPOCH=100, BSTAR=.0001, MEAN_MOTION_DOT=.0001, MEAN_MOTION_DDOT=0)
    now = datetime(2026, 11, 20, 12, tzinfo=timezone.utc)
    points = satellite_positions([fields, {"NORAD_CAT_ID": 100002}], now)["features"]
    assert len(points) == 1
    point = points[0]
    assert point["id"] == "100001"
    assert 350 < point["properties"]["altitude_km"] < 500
    lon, lat = point["geometry"]["coordinates"]
    assert -180 <= lon <= 180 and abs(lat) <= 52
    assert point["properties"]["epoch"] == iso(now)


def test_camera_catalogs_do_not_invent_missing_media_or_coordinates():
    assert parse_dgt({"camaras": [{"id": "x", "latitud": 0, "longitud": 0}]}) == [None]
    xml = '''<kml xmlns="http://earth.google.com/kml/2.2"><Placemark><name>Test</name><description><![CDATA[<img src="http://informo.madrid.es/cam.jpg">]]></description><Point><coordinates>-3.7,40.4,0</coordinates></Point></Placemark></kml>'''
    points = parse_madrid(xml)
    assert len(points) == 1 and points[0]["properties"]["media_url"].startswith("https:")
    assert parse_madrid('<kml><Placemark><Point><coordinates>0,0</coordinates></Point></Placemark></kml>') == []
    assert parse_madrid(xml.replace('cam.jpg', 'cam.jpg?v=1'))[0]['id'] == parse_madrid(xml.replace('cam.jpg', 'cam.jpg?v=2'))[0]['id']
    with pytest.raises(Exception):
        parse_madrid('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><kml>&xxe;</kml>')
    assert parse_caltrans({"data": [{"cctv": {"inService": "false"}}]}) == []


def test_kiwi_wrapper_is_parsed_without_javascript_execution():
    text = 'var kiwisdr_com = [{"gps":"(0, 0)","url":"https://rx.example.org:8073/","name":"RX",},{"gps":"(5,5)","url":"http://127.0.0.1/"}];'
    data = parse_kiwi(text)
    assert len(data["features"]) == 1
    assert data["features"][0]["geometry"]["coordinates"] == [0, 0]
    with pytest.raises(ValueError):
        parse_kiwi('alert("never eval");')


def test_success_failure_stale_empty_and_restart(monkeypatch):
    async def run():
        calls = 0
        async def adapter(_):
            nonlocal calls
            calls += 1
            return {"data": collection([feature("1", 0, 0, {})])}
        monkeypatch.setitem(ADAPTERS, "earthquakes", adapter)
        service = LayerService()
        one, two = await asyncio.gather(service.get("earthquakes"), service.get("earthquakes"))
        assert calls == 1 and one["layer"]["state"] == "ready"
        service.snapshot("earthquakes")["attempt_ts"] = 0
        async def failed(_):
            raise ValueError("offline")
        monkeypatch.setitem(ADAPTERS, "earthquakes", failed)
        stale = await service.get("earthquakes")
        assert stale["layer"]["state"] == "stale" and len(stale["data"]["features"]) == 1
        restarted = LayerService()
        assert restarted.metadata("earthquakes")["state"] == "stale"
        restarted.snapshot("earthquakes")["attempt_ts"] = 0
        async def empty(_):
            return {"data": collection([])}
        monkeypatch.setitem(ADAPTERS, "earthquakes", empty)
        valid_empty = await restarted.get("earthquakes")
        assert valid_empty["layer"]["state"] == "empty"
        assert not valid_empty["data"]["features"]
        await service.http.close()
        await restarted.http.close()
    asyncio.run(run())


def test_celestrak_failed_attempts_are_persisted_for_24h():
    async def run():
        calls = 0
        def handler(request):
            nonlocal calls
            calls += 1
            return httpx.Response(503)
        u = Upstream()
        await u.client.aclose()
        u.client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        for _ in range(2):
            with pytest.raises(Exception):
                await u.text("https://celestrak.org/fixture", ttl=86400)
        assert calls == 1
        await u.close()
    asyncio.run(run())


def test_media_rejects_unregistered_hosts_and_redirects(monkeypatch):
    async def run():
        u = Upstream()
        for url in ["https://127.0.0.1/x", "http://media.example.org/x", "https://evil.example.org/x"]:
            with pytest.raises(ValueError):
                await u.media(url, {"media.example.org"})
        async def dns(*args, **kwargs):
            return [(2, 1, 6, '', ('8.8.8.8', 443))]
        monkeypatch.setattr(asyncio.get_running_loop(), 'getaddrinfo', dns)
        await u.client.aclose()
        u.client = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(302, headers={'location':'http://127.0.0.1/'})))
        with pytest.raises(httpx.HTTPStatusError):
            await u.media('https://media.example.org/audio.m4a', {'media.example.org'})
        await u.close()
    asyncio.run(run())


def test_api_unknown_ids_empty_and_host_protection(monkeypatch):
    from backend import app as module
    async def empty(_):
        return {"data": collection([])}
    monkeypatch.setitem(ADAPTERS, "cctv", empty)
    monkeypatch.setattr(module, "service", LayerService())
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        assert client.get("/api/health").json()["status"] == "ok"
        ids = {layer["id"] for layer in client.get("/api/layers").json()["layers"]}
        assert {"cctv", "kiwisdr", "earthquakes", "airports", "weathercams", "tfl", "radio_ar", "radio_world"} <= ids
        for removed in ("openmhz", "panoramax", "kartaview"):
            assert removed not in ids and removed not in ADAPTERS
            assert client.get(f"/api/layers/{removed}").status_code == 404
        assert client.get("/api/openmhz/fixture/calls").status_code == 404
        assert client.get("/api/openmhz/fixture/calls/1/audio").status_code == 404
        assert client.get('/api/wikidata/entities/not-a-qid').status_code == 422
        assert client.get('/api/wikidata/search?q=x').status_code == 422
        assert client.get('/api/layers/aircraft?lat=91').status_code == 422
        assert client.get('/api/layers/aircraft?provider=unknown').status_code == 422
        assert client.get("/api/layers/unknown").status_code == 404
        assert client.get("/api/cameras/not-registered/image?url=http://127.0.0.1").status_code == 404
        assert client.get("/api/layers/cctv").json()["layer"]["state"] == "empty"
        assert client.get("/api/health", headers={"Host": "evil.example.org"}).status_code == 400


def test_aircraft_api_defaults_to_public_keyless_provider(monkeypatch):
    from backend import app as module
    service=LayerService()
    async def data(url, headers=None, attempts=None):
        assert url.startswith('https://opendata.adsb.fi/api/v3/')
        assert headers == {} and attempts == 1
        return {'ac':[]}
    monkeypatch.setattr(service.http,'json',data)
    monkeypatch.setattr(module,'service',service)
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        result=client.get('/api/layers/aircraft?lat=0&lon=0&radius=25')
        assert result.status_code == 200
        assert result.json()['provider'] == 'adsb_fi'
        assert result.json()['layer']['state'] == 'empty'
        assert not result.json()['quota']['authenticated']
