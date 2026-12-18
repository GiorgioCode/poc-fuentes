from unittest.mock import AsyncMock
import asyncio
import time
import hmac
from fastapi.testclient import TestClient
from backend.kiwi import receive
from backend.app import app


def test_http_authentication(monkeypatch):
    with TestClient(app) as client:
        assert client.get('/api/layers').status_code == 401
        assert client.get('/api/layers', headers={'Authorization':'Bearer wrong'}).status_code == 401
        assert client.get('/api/health').status_code == 200
        monkeypatch.setenv('ATLAS_SERVICE_SECRET','')
        assert client.get('/api/layers').status_code == 401


def test_web_origin_and_ticket(monkeypatch):
    trusted = 'https://visor.example.org'
    monkeypatch.setenv('ATLAS_WEB_ORIGINS',trusted)
    def ticket(seconds):
        expires = int(time.time()) + seconds
        mac = hmac.digest(b'a'*64, f'radio:abc:{expires}'.encode(), 'sha256').hex()
        return f'atlas, {expires}.{mac}'
    valid = ticket(45)
    for origin,protocols,identifier in [
        (trusted+'.attacker.invalid',valid,'abc'), ('null',valid,'abc'), ('',valid,'abc'),
        (trusted,'','abc'), (trusted,ticket(-1),'abc'),(trusted,valid,'xyz'),
        (trusted,valid,'abc')
    ]:
        browser = AsyncMock()
        browser.headers = {'origin':origin,'sec-websocket-protocol':protocols}
        lookup=AsyncMock(return_value=None)
        asyncio.run(receive(browser,identifier,lookup))
        if (origin,protocols,identifier)==(trusted,valid,'abc'):
            browser.accept.assert_awaited_once_with(subprotocol='atlas')
            lookup.assert_awaited_once()
        else:
            browser.close.assert_awaited_once_with(code=1008)
            browser.accept.assert_not_called()
