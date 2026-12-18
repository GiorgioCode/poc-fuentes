import asyncio
import socket
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from backend import kiwi
from backend.core import feature
from backend.providers import parse_kiwi
from backend.kiwi import receiver_endpoint, websocket_url


@pytest.fixture(autouse=True)
def isolate_checks(monkeypatch):
    kiwi.STATUS.clear()
    kiwi.AUDIO.clear()
    kiwi.ROUTE_FAILURES.clear()
    monkeypatch.setattr(kiwi, "CHECKS", asyncio.Semaphore(3))
    monkeypatch.setattr(kiwi, "CHECK_LOCKS", [asyncio.Lock() for _ in range(32)])


def test_official_proxy_port_is_resolved_without_following_redirects():
    endpoint = receiver_endpoint("http://22352.proxy.kiwisdr.com")
    assert websocket_url(endpoint, 123, "SND") == "ws://22352.proxy.kiwisdr.com:8073/123/SND"
    assert websocket_url(endpoint, 123, "W/F") == "ws://22352.proxy.kiwisdr.com:8073/123/W/F"


def test_other_receiver_urls_keep_their_transport_and_port():
    for url, expected in [
        ("https://22352.proxy.kiwisdr.com", "wss://22352.proxy.kiwisdr.com/123/SND"),
        ("http://22352.proxy.kiwisdr.com:1234", "ws://22352.proxy.kiwisdr.com:1234/123/SND"),
        ("http://22352.proxy.kiwisdr.com.example.com", "ws://22352.proxy.kiwisdr.com.example.com/123/SND"),
        ("http://lu4eec.ddns.net:8073", "ws://lu4eec.ddns.net:8073/123/SND"),
    ]:
        assert websocket_url(receiver_endpoint(url), 123, "SND") == expected


def test_proxy_callsigns_and_secondary_server_routes():
    for host, expected in [
        ("ce3pbr.proxy.kiwisdr.com", "ce3pbr.proxy.kiwisdr.com:8073"),
        ("lu4aa.proxy.kiwisdr.com:80", "lu4aa.proxy.kiwisdr.com:8073"),
        ("21086.proxy.kiwisdr.com", "21086.proxy2.kiwisdr.com:8073"),
        ("21086.proxy.kiwisdr.com:8073", "21086.proxy2.kiwisdr.com:8073"),
        ("21xxx.proxy.kiwisdr.com", "21xxx.proxy.kiwisdr.com:8073"),
        ("21.proxy.kiwisdr.com", "21.proxy.kiwisdr.com:8073"),
        ("21086.proxy.kiwisdr.com.example.net", "21086.proxy.kiwisdr.com.example.net"),
    ]:
        endpoint = receiver_endpoint("http://" + host)
        assert endpoint.netloc == expected
        assert receiver_endpoint(endpoint.geturl()) == endpoint


def test_external_channel_policy_and_live_capacity():
    rows = parse_kiwi('[{"gps":"(0,0)","url":"http://rx.example.org","ext_api":"0"},'
                      '{"gps":"(0,1)","url":"http://other.example.org"}]')["features"]
    assert rows[0]["properties"]["ext_api"] == 0
    assert rows[1]["properties"]["ext_api"] is None
    kiwi.check_availability({"users":"0", "users_max":"3"})
    with pytest.raises(kiwi.ReceiverError, match="operador") as exc:
        kiwi.check_availability({"ext_api":"0"})
    assert not exc.value.retry
    with pytest.raises(kiwi.ReceiverError, match="ocupado") as exc:
        kiwi.check_availability({"users":"2", "users_max":"2"})
    assert exc.value.retry


def test_both_channels_use_pinned_address_and_wait_for_real_packets(monkeypatch):
    async def run():
        frames = {"SND": asyncio.Queue(), "W/F": asyncio.Queue()}
        commands = {key: [] for key in frames}
        closed = []
        history = []
        started = asyncio.Event()
        audio = b"SND" + bytes(7) + b"\x03\x04"
        waterfall = b"W/F" + bytes(1037)
        records = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 8073))]

        async def resolve(url):
            return receiver_endpoint(url), records

        async def fake_connect(uri, **options):
            assert options["host"] == "8.8.8.8" and options["port"] == 8073
            assert options["proxy"] is None
            channel = "SND" if uri.endswith("/SND") else "W/F"
            assert uri.startswith("ws://22352.proxy.kiwisdr.com:8073/")
            if channel == "W/F":
                assert {"rate":12000} in history
                started.set()
            async def close():
                closed.append(channel)
            return SimpleNamespace(recv=frames[channel].get, send=AsyncMock(side_effect=commands[channel].append), close=close)

        monkeypatch.setattr(kiwi, "addresses", resolve)
        monkeypatch.setattr(kiwi, "PinnedConnect", fake_connect)
        monkeypatch.setattr(kiwi, "public_status", AsyncMock(return_value={"status":"active"}))
        browser = SimpleNamespace(send_json=AsyncMock(side_effect=history.append), send_bytes=AsyncMock(side_effect=history.append))
        state = kiwi.Receiver(browser)
        task = asyncio.create_task(state.audio({"receiver_url":"http://22352.proxy.kiwisdr.com"}))
        async with asyncio.timeout(2):
            await frames["SND"].put(b"MSG sample_rate=12000.2 audio_rate=12000")
            await frames["SND"].put(b"SND\x10" + bytes(18))  # compressed, not PCM
            while not frames["SND"].empty() or not state.rate:
                await asyncio.sleep(0)
            assert not state.audio_ready.is_set() and not started.is_set()
            assert not any("rate" in item for item in history)
            await frames["SND"].put(audio)
            await started.wait()
            await frames["W/F"].put(b"MSG wf_setup")
            while "SET wf_comp=0" not in commands["W/F"]:
                await asyncio.sleep(0)
            assert {"spectrum":True} not in history
            await frames["W/F"].put(waterfall)
            while waterfall not in history:
                await asyncio.sleep(0)
            assert history.index({"spectrum":True}) < history.index(waterfall)
            for sent in commands.values():
                assert sent[:2] == ["SET auth t=kiwi p=", "SET ident_user=112233"]
            await frames["W/F"].put(b"MSG too_busy=1")
            while not any(isinstance(item, dict) and item.get("spectrum") is False for item in history):
                await asyncio.sleep(0)
            await frames["SND"].put(audio)
            while history.count(audio) < 2:
                await asyncio.sleep(0)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            assert sorted(closed) == ["SND", "W/F"]
            assert not state.channels
    asyncio.run(run())


def test_disallowed_and_full_stations_are_not_suggested(monkeypatch):
    features = [feature(i, i, 0, {"name":str(i), "ext_api":0 if i == 1 else 4,
                                  "receiver_url":f"http://{i}.example.org"}) for i in range(8)]
    checked = []

    async def resolve(url):
        return receiver_endpoint(url), []

    async def status(endpoint, records):
        key = int(endpoint.hostname.split(".")[0])
        checked.append(key)
        if key == 2:
            return {}
        return {"status":"active","users":"2" if key == 3 else "1","users_max":"2",
                "ext_api":"0" if key == 4 else "2"}

    monkeypatch.setattr(kiwi, "addresses", resolve)
    monkeypatch.setattr(kiwi, "public_status", status)
    assert asyncio.run(kiwi.nearby_receivers(features, "missing")) is None
    result = asyncio.run(kiwi.nearby_receivers(features, "0"))
    assert [item["id"] for item in result] == ["5", "6"]
    assert all(item["free"] == 1 for item in result)
    assert sorted(checked) == [2,3,4,5,6]


def test_transient_connection_failure_is_bounded_and_reported(monkeypatch):
    async def run():
        browser = SimpleNamespace(send_json=AsyncMock())
        dial = AsyncMock(side_effect=ConnectionRefusedError)
        monkeypatch.setattr(kiwi, "dial", dial)
        monkeypatch.setattr(kiwi, "PROXY_DELAYS", (0,0))
        with pytest.raises(kiwi.ReceiverError, match="proxy") as exc:
            await kiwi.Receiver(browser).open_socket(receiver_endpoint("http://22352.proxy.kiwisdr.com"), [], 123, "SND")
        assert dial.await_count == 3
        assert browser.send_json.await_count == 2
        assert exc.value.retry
    asyncio.run(run())


def test_proxy_resolution_rejects_mixed_private_and_public_addresses(monkeypatch):
    async def run():
        lookup = AsyncMock(return_value=[
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 8073)),
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 8073)),
        ])
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", lookup)
        with pytest.raises(kiwi.ReceiverError, match="pública"):
            await kiwi.addresses("http://21086.proxy.kiwisdr.com")
        lookup.assert_awaited_once_with("21086.proxy2.kiwisdr.com", 8073, type=socket.SOCK_STREAM)
    asyncio.run(run())


def test_status_deduplicates_checks_and_respects_external_capacity(monkeypatch):
    async def run():
        item = {"receiver_url":"http://test.example.org:8073", "ext_api":4}
        status = AsyncMock(return_value={"status":"active", "users":"1", "users_max":"8", "ext_api":"2"})
        monkeypatch.setattr(kiwi, "public_status", status)
        monkeypatch.setattr(kiwi, "addresses", AsyncMock(return_value=(receiver_endpoint(item["receiver_url"]), [])))
        results = await asyncio.gather(*(kiwi.inspect_station(item) for _ in range(3)))
        assert status.await_count == 1
        summary = kiwi.station_state(item, results[0])
        assert summary["state"] == "available" and summary["free"] == 2
        kiwi.remember(kiwi.AUDIO, item["receiver_url"], kiwi.time.monotonic())
        assert kiwi.station_state(item, results[0])["state"] == "audio"
        assert kiwi.station_state(item, {"ext_api":"0"})["state"] == "restricted"
    asyncio.run(run())


@pytest.mark.parametrize("info", [{"ext_api":"0"},{"users":"4","users_max":"4"},{"http":403},{"http":429},{"offline":"yes"}])
def test_live_policy_blocks_dial_even_if_directory_suggests_free(monkeypatch, info):
    item = {"receiver_url":"http://rx.example.org:8073","ext_api":4,"users":"0","users_max":"4"}
    monkeypatch.setattr(kiwi,"addresses",AsyncMock(return_value=(receiver_endpoint(item["receiver_url"]),[])))
    monkeypatch.setattr(kiwi,"public_status",AsyncMock(return_value=info))
    dial = AsyncMock()
    monkeypatch.setattr(kiwi,"dial",dial)
    with pytest.raises(kiwi.ReceiverError):
        asyncio.run(kiwi.Receiver(SimpleNamespace(send_json=AsyncMock())).audio(item))
    dial.assert_not_awaited()


def test_only_published_route_can_replace_failed_proxy(monkeypatch):
    async def run():
        url = "http://21086.proxy.kiwisdr.com"
        original = kiwi.urlsplit(url)
        resolver = AsyncMock(return_value=(original, []))
        monkeypatch.setattr(kiwi,"resolve_public",resolver)
        monkeypatch.setattr(kiwi,"public_status",AsyncMock(side_effect=[{"network":True},{"status":"active","ext_api":"0"}]))
        result = await kiwi.inspect_station({"receiver_url":url},resolved=(receiver_endpoint(url),[]))
        resolver.assert_awaited_once_with(original)
        assert result["original"]
        with pytest.raises(kiwi.ReceiverError,match="operador"):
            kiwi.check_availability(result)
    asyncio.run(run())


def test_shared_route_cooldown_does_not_block_manual_checks(monkeypatch):
    async def run():
        for name in ('a','b'):
            kiwi.record_route(receiver_endpoint(f'http://{name}.proxy.kiwisdr.com'),False)
        item={"receiver_url":"http://c.proxy.kiwisdr.com"}
        status=AsyncMock(return_value={"status":"active"})
        monkeypatch.setattr(kiwi,"public_status",status)
        assert (await kiwi.inspect_station(item))["network"]
        status.assert_not_awaited()
        endpoint=receiver_endpoint(item["receiver_url"])
        assert (await kiwi.inspect_station(item,interactive=True,resolved=(endpoint,[])))["status"]=="active"
        assert not kiwi.route_down(endpoint)
    asyncio.run(run())


def test_nearby_matches_frequency_and_prioritizes_received_audio(monkeypatch):
    features=[feature(i,i,0,{"receiver_url":f"http://r{i}.example.org", "name":str(i), "ext_api":4,
                              "bands":"2000000-30000000" if i==1 else "0-30000000"}) for i in range(4)]
    kiwi.remember(kiwi.AUDIO,features[3]['properties']['receiver_url'],kiwi.time.monotonic())
    check=AsyncMock(return_value={"status":"active","users":"1","users_max":"4","latency":20})
    monkeypatch.setattr(kiwi,'inspect_station',check)
    result=asyncio.run(kiwi.nearby_receivers(features,"0",1000))
    assert [item["id"] for item in result]==["3","2"]
    assert check.await_count==2


def test_map_status_is_limited_to_registered_receivers(monkeypatch):
    from fastapi.testclient import TestClient
    from backend import app as module
    key = 'a'*20
    item = feature(key, 0, 0, {"receiver_url":"https://rx.example.org", "ext_api":2})
    service = SimpleNamespace(get=AsyncMock(return_value={"data":{"features":[item]}}),
                              http=SimpleNamespace(close=AsyncMock()))
    check = AsyncMock(return_value={"status":"active","users":"1","users_max":"8","latency":32})
    monkeypatch.setattr(module,'service',service)
    monkeypatch.setattr(module,'inspect_station',check)
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        path='/api/receivers/status'
        assert client.get(path,params={'ids':'http://example.org'}).status_code == 422
        assert client.get(path,params={'ids':','.join([key]*5)}).status_code == 422
        result=client.get(path,params={'ids':key+','+'b'*20}).json()
        assert result == {'receivers':[{'id':key, 'state':'available', 'free':2, 'latency':32}]}
        check.assert_awaited_once_with(item['properties'])
