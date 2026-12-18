"""HTTP contract checks for the unified news tool with isolated public-data fixtures."""
import copy
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend.core import feature, iso


@pytest.fixture
def news_api(monkeypatch):
    from backend import app as module

    now = time.time()
    articles = [
        {'id': 'rss-iran', 'title': 'Operación de ciberespionaje en Irán',
         'summary': 'Un informe analiza una campaña de malware.', 'source_url': 'https://example.org/iran-report',
         'publisher': 'Medio A', 'publisher_group': 'grupo-a', 'published_at': iso(now - 60),
         'topics': ['intelligence', 'cyber'], 'language': 'es'},
        {'id': 'rss-argentina', 'title': 'Minería de litio en Argentina',
         'summary': 'Debate sobre recursos naturales.', 'source_url': 'https://example.org/argentina-report',
         'publisher': 'Medio B', 'publisher_group': 'grupo-b', 'published_at': iso(now - 120),
         'topics': ['resources'], 'language': 'es'},
        {'id': 'rss-unlocated', 'title': 'Análisis sobre espionaje sin ubicación publicada',
         'summary': 'La investigación no identifica un lugar.', 'source_url': 'https://example.org/unlocated-report',
         'publisher': 'Medio A', 'publisher_group': 'grupo-a', 'published_at': iso(now - 180),
         'topics': ['intelligence'], 'language': 'es'},
    ]
    events = [
        feature('event-iran', 51.389, 35.6892, {'source_url': articles[0]['source_url'],
                'observed_at': iso(now - 30), 'location': 'Teherán, Irán', 'country_code': 'IR',
                'actors': 'Agencia COBRA', 'actor_types': ['SPY'], 'topics': ['intelligence']}),
        feature('event-chile', -70.6693, -33.4489, {'source_url': 'https://example.org/chile-defense',
                'observed_at': iso(now - 45), 'location': 'Santiago, Chile', 'country_code': 'CL',
                'actors': 'Fuerzas de defensa', 'actor_types': ['MIL'], 'topics': ['military']}),
    ]
    calls = []
    event_state = {'id': 'gdelt', 'name': 'Información y noticias', 'state': 'ready',
                   'stale': False, 'fetched_at': iso(now)}

    async def get(layer_id, **kwargs):
        assert layer_id == 'gdelt' and not kwargs
        calls.append('gdelt')
        return {'layer': copy.deepcopy(event_state), 'data': {'type': 'FeatureCollection', 'features': copy.deepcopy(events)}}

    async def catalog(http):
        assert http is upstream
        calls.append('rss')
        return {'at': now, 'history_started_at': iso(now - 31 * 86400), 'articles': copy.deepcopy(articles),
                'sources': [{'name': 'Medio A', 'url': 'https://example.org/feed', 'state': 'ready',
                             'fetched_at': iso(now), 'articles': len(articles)}]}

    async def close():
        pass

    upstream = SimpleNamespace(close=close)
    service = SimpleNamespace(http=upstream, get=get, metadata=lambda key: copy.deepcopy(event_state))
    monkeypatch.setattr(module, 'service', service)
    monkeypatch.setattr(module.news_trends, 'catalog', catalog)
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        yield client, calls, event_state


def test_news_analysis_http_unifies_registered_catalogs_and_preserves_dates(news_api):
    client, calls, _ = news_api
    response = client.get('/api/news/analysis')
    assert response.status_code == 200
    data = response.json()
    assert sorted(calls) == ['gdelt', 'rss']
    assert data['summary']['article_count'] == data['article_count'] == 4
    assert data['summary']['gdelt_records'] == 2
    linked = next(article for article in data['articles'] if article['id'] == 'rss-iran')
    assert linked['origin_sources'] == ['rss', 'gdelt'] and linked['record_count'] == 1
    assert linked['title'] == 'Operación de ciberespionaje en Irán'
    assert linked['date_kind'] == 'published' and linked['published_at']
    event = next(article for article in data['articles'] if article['id'] == 'event-chile')
    assert event['date_kind'] == 'observed' and event['published_at'] is None
    assert data['map']['type'] == 'FeatureCollection' and data['groups']
    assert any(source['name'] == 'GDELT Events' and source['state'] == 'ready' for source in data['sources'])


def test_news_analysis_http_search_topics_country_and_location_filters_share_map(news_api):
    client, _, _ = news_api
    response = client.get('/api/news/analysis', params={
        'q': '  cobra iran  ', 'topics': 'intelligence,cyber,intelligence', 'country': 'ir',
        'located_only': 'true', 'hours': 168,
    })
    assert response.status_code == 200
    data = response.json()
    assert data['summary']['query'] == 'cobra iran' and data['window_hours'] == 168
    assert [row['id'] for row in data['articles']] == ['rss-iran']
    assert data['summary']['located_count'] == data['summary']['map_point_count'] == 1
    assert data['map']['features'][0]['geometry']['coordinates'] == [51.389, 35.6892]
    assert data['map']['features'][0]['properties']['method'] == 'gdelt_event'
    assert data['history_partial'] is True
    assert client.get('/api/news/analysis?topics=').json()['summary']['article_count'] == 0
    located = client.get('/api/news/analysis?located_only=true').json()
    assert located['summary']['article_count'] == located['summary']['located_count'] == 3
    assert located['summary']['unlocated_count'] == 0


def test_unified_map_layer_keeps_compatibility_id_and_rss_inferred_locations(news_api):
    client, _, _ = news_api
    response = client.get('/api/layers/gdelt')
    assert response.status_code == 200
    data = response.json()
    assert data['layer']['id'] == 'gdelt' and data['layer']['name'] == 'Información y noticias'
    assert data['layer']['count'] == data['summary']['map_point_count'] == len(data['data']['features'])
    points = {point['properties']['id']: point for point in data['data']['features']}
    assert set(points) == {'rss-iran', 'rss-argentina', 'event-chile'}
    assert points['rss-argentina']['properties']['method'] == 'text_country'
    assert points['rss-argentina']['properties']['approximate'] is True
    assert points['rss-iran']['properties']['method'] == 'gdelt_event'
    assert 'no verifica' in data['note']


def test_unified_news_reports_unavailable_event_source_without_hiding_rss(news_api):
    client, _, event_state = news_api
    event_state.update(state='unavailable', stale=True)
    response = client.get('/api/news/analysis')
    assert response.status_code == 200
    data = response.json()
    assert data['summary']['article_count'] >= 3
    gdelt = next(source for source in data['sources'] if source['name'] == 'GDELT Events')
    assert gdelt['state'] == 'stale'


@pytest.mark.parametrize('parameters', [
    {'hours': 23}, {'hours': 721}, {'hours': 'week'}, {'q': 'x' * 181},
    {'topics': 'unknown'}, {'topics': 'intelligence,unknown'}, {'country': 'ARG'},
    {'country': '1R'}, {'located_only': 'perhaps'},
])
def test_news_analysis_rejects_invalid_parameters_before_loading_sources(news_api, parameters):
    client, calls, _ = news_api
    response = client.get('/api/news/analysis', params=parameters)
    assert response.status_code == 422
    assert calls == []
