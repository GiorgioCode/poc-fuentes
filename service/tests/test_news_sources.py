"""Editorial registry checks without network requests."""
from collections import Counter
from urllib.parse import urlparse

from backend.news_sources import SOURCES


def test_verified_registry_has_unique_sources_and_preserves_original_ids():
    assert len(SOURCES) == 34
    assert len({source['id'] for source in SOURCES}) == len(SOURCES)
    assert [source['id'] for source in SOURCES[:4]] == ['bbc', 'dw', 'france24', 'onu']
    assert len({source['url'] for source in SOURCES}) == len(SOURCES)
    for source in SOURCES:
        assert urlparse(source['url']).scheme == 'https'
        assert source['hosts'] and isinstance(source['hosts'], tuple)
        assert all(host and '/' not in host and '*' not in host for host in source['hosts'])


def test_registry_covers_spanish_english_and_intelligence_specialists():
    assert Counter(source['language'] for source in SOURCES) == {'es': 11, 'en': 23}
    specialists = {source['id']: source['focus'] for source in SOURCES}
    assert specialists['bellingcat'] == 'intelligence'
    assert specialists['occrp'] == specialists['icij'] == 'investigation'
    assert specialists['therecord'] == specialists['securityweek'] == 'cyber'
    assert specialists['zonamilitar'] == specialists['usninews'] == 'defense'
    assert specialists['mongabay'] == 'resources'


def test_language_editions_and_verified_sister_titles_share_publisher_group():
    sources = {source['id']: source for source in SOURCES}
    assert all(source['publisher_group'] for source in SOURCES)
    assert sources['bbc']['publisher_group'] == sources['bbc_world']['publisher_group'] == 'bbc'
    assert sources['france24']['publisher_group'] == sources['rfi']['publisher_group'] == 'france-medias-monde'
    assert sources['escenariomundial']['publisher_group'] == sources['zonamilitar']['publisher_group'] == 'blue-field-media'
    assert sources['dw']['publisher_group'] != sources['bbc']['publisher_group']
    for first in SOURCES:
        for second in SOURCES:
            if set(first['hosts']) & set(second['hosts']):
                assert first['publisher_group'] == second['publisher_group']
