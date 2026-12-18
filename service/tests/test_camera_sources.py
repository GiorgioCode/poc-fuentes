import asyncio
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

from backend import cameras, core
from backend.core import collection, feature
from backend.service import ADAPTERS, LayerService


def record(**props):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [0, 0]}, "properties": props}


def test_live_streams_formats_precision_attribution_and_stable_ids():
    rows = [record(name="Camera", country_code="DE", url=f"https://cams.example.org/{fmt}",
        url_type=fmt, coordinates_quality=quality, attribution="Published operator",
        last_verified="2026-06-21T01:34:50+00:00", status="active")
        for fmt, quality in [("mp4", "exact"), ("hls", "city"), ("mjpeg", "country_centroid")]]
    points = cameras.parse_live_streams(collection(rows))
    assert [p["properties"]["media_type"] for p in points] == ["video", "video", "image"]
    assert [p["properties"]["approximate"] for p in points] == [False, True, True]
    assert points[2]["properties"]["media_format"] == "mjpeg"
    assert points[0]["properties"]["attribution"] == "Published operator"
    assert points[0]["properties"]["last_verified"].startswith("2026-06-21")
    assert "observed_at" not in points[0]["properties"]
    assert "no verificada" in points[0]["properties"]["availability"]
    changed = deepcopy(rows[0])
    changed["properties"]["name"] = "Renamed"
    assert cameras.parse_live_streams(collection([changed]))[0]["id"] == points[0]["id"]
    assert len(cameras.parse_live_streams(collection(rows+rows))) == 3


@pytest.mark.parametrize("parse", [cameras.parse_live_streams, cameras.parse_argus])
def test_import_rejects_invalid_catalog_records(parse):
    with pytest.raises(ValueError):
        parse({"type": "FeatureCollection", "features": {}})
    invalid = [None, {}, {"type": "Feature", "properties": None, "geometry": None}]
    for url, coords in [("http://127.0.0.1/x", [0, 0]), ("javascript:alert(1)", [0, 0]),
            ("https://cams.example.org/x", [190, 0]), ("https://cams.example.org/x", [0])]:
        row = record(url=url, feedUrl=url, country_code="DE", country="DE", directEligible=True, feedType="image")
        row["geometry"]["coordinates"] = coords
        invalid.append(row)
    assert parse({"type": "FeatureCollection", "features": invalid}) == []


def test_argus_media_selection_units_unknown_country_and_external_handling():
    rows = [record(id=str(i), name="Camera", feedType=fmt, directEligible=direct,
        feedUrl="https://cams.example.org/feed", streamUrl="https://cams.example.org/stream?format=hls",
        playerUrl="https://cams.example.org/player", country="US", updateRate=60000)
        for i, (fmt, direct) in enumerate([("m3u8", True), ("image/jpeg", True), ("mjpeg", True),
            ("iframe", False), ("txdot-json", True), ("mp4", False)])]
    rows[1]["properties"]["country"] = "Published region"
    points = cameras.parse_argus({**collection(rows), "metadata": {"generated": "2026-07-24T20:07:39Z"}})
    props = [f["properties"] for f in points]
    assert [p["media_type"] for p in props] == ["video", "image", "image", "external", "external", "external"]
    assert props[0]["media_format"] == "hls" and props[0]["media_url"].endswith("?format=hls")
    assert props[0]["refresh_seconds"] == 60
    assert props[1]["country"] == "ZZ" and props[1]["country_label"] == "Published region"
    assert props[2]["media_format"] == "mjpeg"
    assert props[3]["media_url"] == "https://cams.example.org/player"
    assert props[0]["catalog_record_date"] == "2026-07-24T20:07:39+00:00"
    assert "last_verified" not in props[0]


def test_cctv_merges_sources_coverage_and_failure_without_contacting_media(monkeypatch):
    local = feature("local", 0, 0, {"id": "local", "name": "Camera", "country": "DE", "media_url": "https://cams.example.org/a"})
    duplicate = deepcopy(local)
    duplicate["id"] = duplicate["properties"]["id"] = "duplicate"
    duplicate["properties"]["media_url"] = "https://CAMS.example.org:443/a#player"
    other = feature("other", 1, 1, {"id": "other", "name": "Other", "country": "JP", "media_url": "https://cams.example.org/b"})
    async def first():
        return [local]
    async def second():
        return [duplicate, other]
    class Offline:
        async def json(self, *args, **kwargs):
            raise RuntimeError("offline")
        text = json
    monkeypatch.setattr(cameras, "live_streams", first)
    monkeypatch.setattr(cameras, "argus", second)
    payload = asyncio.run(cameras.cctv(Offline()))
    assert len(payload["data"]["features"]) == 2
    assert payload["partial"]
    assert payload["diagnostics"][1]["duplicates"] == 1
    coverage = {r["code"]: r["count"] for r in payload["coverage"]}
    assert coverage["DE"] == 1 and coverage["JP"] == 1
    assert sum(coverage.values()) == 2


def test_cctv_map_payload_is_small_and_details_keep_full_metadata(monkeypatch):
    from backend import app as module
    async def adapter(_):
        return {"data": collection([feature("camera", 0, 0, {"id": "camera", "name": "Camera",
            "media_url": "https://cams.example.org/a", "media_format": "hls", "attribution": "Operator"}),
            feature("second", 1, 1, {"name": "Southbound", "camera_direction": "NW",
                "direction": "Southbound", "media_url": "https://cams.example.org/b"})])}
    monkeypatch.setitem(ADAPTERS, "cctv", adapter)
    monkeypatch.setattr(module, "service", LayerService())
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        response = client.get("/api/layers/cctv")
        assert response.status_code == 200
        assert response.json()["data"]["features"][0]["properties"] == {"id": "camera", "name": "Camera"}
        assert response.json()["data"]["features"][1]["properties"] == {
            "id": "second", "name": "Southbound", "camera_direction": "NW"}
        detail = client.get("/api/cameras/camera").json()
        assert detail["media_format"] == "hls" and detail["attribution"] == "Operator"
        assert client.get("/api/cameras/camera/image").status_code == 400


def test_api_only():
    from backend import app as module
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        assert client.get("/").status_code == 404
        response = client.get("/api/health")
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["mode"] == "api"
