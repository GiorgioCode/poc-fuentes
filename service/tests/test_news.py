import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.core import Upstream, collection, feature
from backend.news import article, parse_article, public_html
from backend.service import ADAPTERS, LayerService


HTML = '<html><head><title>Título publicado</title></head><body><nav><p>Menú de navegación</p></nav><article><h1>Una noticia pública</h1><p>' + 'Contenido público de prueba. ' * 12 + '</p><p>' + 'Segundo párrafo publicado. ' * 8 + '</p><script>alert("nunca ejecutar")</script></article><footer>Suscribite al boletín</footer></body></html>'


def test_reader_extracts_only_published_text():
    result = parse_article(HTML)
    assert result['title'] == 'Una noticia pública'
    assert len(result['paragraphs']) == 2
    assert all(text not in json.dumps(result) for text in ['Menú', 'Suscribite', 'alert(', '<script'])
    with pytest.raises(ValueError):
        parse_article('<html><h1>Iniciar sesión</h1><p>Contenido reservado</p></html>')


def test_reader_pins_public_ip_uses_tls_hostname_and_never_forwards_secrets(monkeypatch):
    async def run():
        async def dns(*args, **kwargs):
            return [(2, 1, 6, '', ('8.8.8.8', 443))]
        monkeypatch.setattr(asyncio.get_running_loop(), 'getaddrinfo', dns)
        calls = []
        def handler(request):
            calls.append(request)
            assert request.url.host == '8.8.8.8'
            assert request.headers['host'] == 'news.example.org'
            assert request.extensions['sni_hostname'] == 'news.example.org'
            assert 'x-api-key' not in request.headers and 'cookie' not in request.headers
            return httpx.Response(200, text=HTML, headers={'Content-Type':'text/html'})
        http = Upstream();await http.client.aclose()
        http.client = httpx.AsyncClient(transport=httpx.MockTransport(handler), headers={'x-api-key':'never-forward'}, cookies={'private':'never-forward'})
        first = await article(http, 'https://news.example.org/published')
        second = await article(http, 'https://news.example.org/published')
        assert first == second and first['available'] and len(calls) == 1
        await http.close()
    asyncio.run(run())


@pytest.mark.parametrize('url', ['http://127.0.0.1/', 'https://news.example.org:8073/', 'file:///etc/passwd'])
def test_reader_rejects_private_or_unusual_destinations(url):
    async def run():
        http = Upstream()
        with pytest.raises(ValueError):
            await public_html(http, url)
        await http.close()
    asyncio.run(run())


def test_reader_checks_redirect_dns_and_rejects_non_html(monkeypatch):
    async def run():
        async def dns(host, *args, **kwargs):
            return [(2, 1, 6, '', ('127.0.0.1' if host == 'private.example.org' else '8.8.8.8', 443))]
        monkeypatch.setattr(asyncio.get_running_loop(), 'getaddrinfo', dns)
        calls = []
        def handler(request):
            calls.append(request)
            if request.url.path == '/redirect':
                return httpx.Response(302, headers={'Location':'https://private.example.org/secret'})
            return httpx.Response(200, content=b'not HTML', headers={'Content-Type':'application/pdf'})
        http=Upstream();await http.client.aclose();http.client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with pytest.raises(ValueError, match='no público'):
            await public_html(http, 'https://news.example.org/redirect')
        assert len(calls) == 1
        result = await article(http, 'https://news.example.org/document')
        assert not result['available'] and 'paragraphs' not in result
        await article(http, 'https://news.example.org/document')
        assert len(calls) == 2  # failed attempts are cached as well
        await http.close()
    asyncio.run(run())


def test_article_endpoint_accepts_only_registered_events(monkeypatch):
    from backend import app as module
    async def events(_):
        return {'data':collection([feature('registered', 0, 0, {'source_url':'https://news.example.org/published'})])}
    async def reader(_, url):
        assert url == 'https://news.example.org/published'
        return {'available':True, 'title':'Título', 'paragraphs':['Texto publicado']}
    monkeypatch.setitem(ADAPTERS, 'gdelt', events)
    monkeypatch.setattr(module, 'service', LayerService())
    monkeypatch.setattr(module.news, 'article', reader)
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        assert client.get('/api/gdelt/unknown/article?url=http://127.0.0.1/').status_code == 404
        result = client.get('/api/gdelt/registered/article')
        assert result.status_code == 200 and result.json()['title'] == 'Título'
