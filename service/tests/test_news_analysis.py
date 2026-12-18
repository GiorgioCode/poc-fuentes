"""Semantic checks for the local cross-catalog news analyzer."""
import copy
import time

from backend.core import feature, iso, write_cache
from backend import news_analysis as analysis


def rss(identifier='rss-one', title='Espionaje en Buenos Aires, Argentina', age=0, **extra):
    return {'id':identifier, 'news_catalog':'rss', 'name':title, 'title':title,
        'source_url':'https://example.org/' + identifier, 'publisher':'Medio A',
        'published_at':iso(time.time() - age), 'topics':['intelligence'], **extra}


def gdelt(identifier='event-one', url='https://example.org/article', lon=-58.12, lat=-34.71, **extra):
    return feature(identifier, lon, lat, {'source_url':url, 'observed_at':iso(),
        'location':'Buenos Aires, Argentina', 'actors':'GOBIERNO / SERVICIO DE INTELIGENCIA',
        'event_code':'064', 'actor_types':['GOV','SPY'], 'topics':['intelligence'], **extra})


def test_cross_catalog_deduplication_retains_rss_identity_headline_and_exact_gdelt_coordinates():
    article = rss(source_url='https://www.example.org/report?utm_source=rss', publisher_group='Medio')
    event = gdelt(url='https://example.org/report', lon=-58.1234567, lat=-34.7654321)
    original = copy.deepcopy((article, event))
    result = analysis.analyze([article], [event])
    assert result['summary']['article_count'] == 1
    row = result['articles'][0]
    assert row['id'] == article['id'] and row['news_catalog'] == 'rss'
    assert row['title'] == article['title'] and row['publisher_group'] == 'Medio'
    assert row['date_kind'] == 'published' and row['published_at'] == article['published_at']
    assert row['record_count'] == 1 and row['actor_types'] == ['GOV','SPY']
    assert row['locations'][0]['method'] == 'gdelt_event'
    assert result['map']['features'][0]['geometry']['coordinates'] == [-58.1234567, -34.7654321]
    assert (article, event) == original


def test_multiple_gdelt_records_are_one_article_with_multiple_locations_and_observed_dates():
    first = gdelt('one')
    second = gdelt('two', lon=-70.64827, lat=-33.45694, location='Santiago, Chile')
    result = analysis.analyze([], [first, second])
    row = result['articles'][0]
    assert len(result['articles']) == 1 and row['record_count'] == 2
    assert len(row['locations']) == 2 and len(result['map']['features']) == 2
    assert row['published_at'] is None and row['date_kind'] == 'observed'
    assert row['observed_at'] and 'Sin titular verificado' in row['summary']
    assert row['title'].startswith('Noticia indexada por GDELT') and 'CAMEO' not in row['title']
    assert result['groups'][0]['articles'][0]['published_at'] is None
    assert result['groups'][0]['date_kind'] == 'observed'


def test_search_normalizes_accents_combines_words_and_supports_phrases_and_gdelt_urls():
    rows = [rss('a', 'Operaciones de inteligencia en Irán'),
            rss('b', 'Debate sobre inteligencia artificial en Argentina', topics=[])]
    event = gdelt(url='https://news.example.org/cyber-security-ransomware-brecha', topics=['cyber'])
    assert [r['id'] for r in analysis.analyze(rows, [event], q='inteligéncia Irán')['articles']] == ['a']
    assert len(analysis.analyze(rows, [], q='"operaciones de inteligencia"')['articles']) == 1
    assert not analysis.analyze(rows, [], q='"inteligencia operaciones"')['articles']
    assert len(analysis.analyze([], [event], q='ransomware cyber')['articles']) == 1


def test_topic_selection_uses_or_and_an_empty_selection_matches_nothing():
    rows = [rss('a', 'Una noticia de espionaje', topics=['intelligence']),
            rss('b', 'Una noticia de malware', topics=['cyber']),
            rss('c', 'Una noticia cultural', topics=[])]
    assert len(analysis.analyze(rows, [], topics=None)['articles']) == 3
    assert not analysis.analyze(rows, [], topics=[])['articles']
    assert {r['id'] for r in analysis.analyze(rows, [], topics=['intelligence','cyber'])['articles']} == {'a','b'}


def test_geolocation_uses_explicit_city_names_and_clearly_marks_country_representation():
    city = analysis.infer_locations('Funcionarios se reúnen en Kiev, Ucrania')
    assert len(city) == 1 and city[0]['country_code'] == 'UA'
    assert city[0]['lat'] == 50.45466 and city[0]['method'] == 'text_city'
    country = analysis.infer_locations('Sanciones económicas contra Rusia')
    assert len(country) == 1 and country[0]['country_code'] == 'RU'
    assert country[0]['precision'] == 'country' and country[0]['approximate']
    assert 'representativo' in country[0]['note'] and 'no ubica el hecho' in country[0]['note']


def test_publisher_actor_nationality_and_url_never_invent_an_rss_location():
    article = rss(title='Informe sobre espionaje sin lugar mencionado', summary='El servicio anunció una investigación.',
        publisher='BBC Londres', source_url='https://www.london.example.org/moscow-spy',
        actors='RUSIA / ESTADOS UNIDOS', actor_countries=['RUS','USA'])
    result = analysis.analyze([article], [])
    assert result['articles'][0]['locations'] == []
    assert result['articles'][0]['location_status'] == 'unlocated'
    assert not result['map']['features']
    assert not analysis.analyze([article], [], located_only=True)['articles']


def test_common_words_peace_victory_and_nice_do_not_invent_city_markers():
    assert analysis.infer_locations('La paz mundial enfrenta una nueva amenaza') == []
    assert analysis.infer_locations('Victoria electoral del oficialismo') == []
    assert analysis.infer_locations('Nice words follow diplomatic meeting') == []
    assert analysis.infer_locations('La música latina gana audiencia mundial') == []
    assert analysis.infer_locations('Reunión de ministros sin lugar anunciado') == []
    assert analysis.infer_locations('La Paz, Bolivia: reunión de ministros')[0]['country_code'] == 'BO'


def test_country_and_located_filters_keep_distinct_articles_and_facets():
    rows = [rss('ar', 'Espionaje en Buenos Aires, Argentina'),
            rss('ua', 'Defensa militar en Ucrania'), rss('unknown', 'Debate sin localización')]
    result = analysis.analyze(rows, [], country='ar')
    assert [row['id'] for row in result['articles']] == ['ar']
    assert {row['value'] for row in result['facets']['countries']} == {'AR','UA'}
    assert result['summary']['located_count'] == 1 and result['summary']['unlocated_count'] == 0
    assert len(analysis.analyze(rows, [], located_only=True)['articles']) == 2


def test_windows_use_publication_for_rss_and_observation_for_gdelt_not_event_date():
    rows = [rss('new', age=10), rss('week', age=6*86400), rss('month', age=20*86400), rss('old', age=31*86400)]
    event = gdelt(event_date='1999-01-01')
    assert len(analysis.analyze(rows, [event], hours=24)['articles']) == 2
    assert len(analysis.analyze(rows, [event], hours=168)['articles']) == 3
    assert len(analysis.analyze(rows, [event], hours=720)['articles']) == 4
    assert not analysis.analyze([rss(published_at='invalid')], [])['articles']
    assert not analysis.analyze([], [gdelt(observed_at='invalid')])['articles']


def test_invalid_coordinates_do_not_create_map_points_and_no_geocoding_fallback_is_claimed():
    event = gdelt()
    event['geometry']['coordinates'] = [float('nan'), 35]
    result = analysis.analyze([], [event])
    assert result['summary']['article_count'] == 1
    assert not result['map']['features']
    assert result['articles'][0]['location_status'] == 'unlocated'


def test_related_rss_and_gdelt_slugs_group_without_claiming_gdelt_has_a_headline():
    article = rss('real', 'Ucrania denuncia un nuevo ataque militar ruso contra Kiev', age=3600)
    event = gdelt(url='https://other.example.org/ucrania-denuncia-nuevo-ataque-militar-ruso-contra-kiev')
    result = analysis.analyze([article], [event])
    assert len(result['groups']) == 1
    group = result['groups'][0]
    assert group['publisher_count'] == 2 and group['article_count'] == 2 and group['date_kind'] == 'mixed'
    assert group['articles'][0]['news_catalog'] == 'gdelt'  # Newest indexed record.
    assert group['title'] == article['title']  # Prefer a published headline for the group.
    unknown = next(row for row in group['articles'] if row['news_catalog'] == 'gdelt')
    assert unknown['published_at'] is None and not unknown['headline_available']
    assert 'No verifica' not in group['title']  # No invented article prose.


def test_analyzer_caps_catalog_size(monkeypatch):
    monkeypatch.setattr(analysis, 'MAX_ARTICLES', 3)
    rows = [rss(str(i), 'Noticia de espionaje en Buenos Aires') for i in range(8)]
    result = analysis.analyze(rows, [gdelt()])
    assert len(result['articles']) == 3 and result['summary']['catalog_count'] == 3


def test_cached_public_headline_enriches_gdelt_without_changing_observation_to_publication():
    event = gdelt(url='https://www.example.org/news?utm_source=gdelt')
    write_cache('news-reader-test', {'attempt':time.time(), 'result':{
        'available':True, 'source_url':'https://example.org/news',
        'title':'Nuevo ciberataque afecta a un servicio de inteligencia'}})
    write_cache('news-reader-unavailable', {'attempt':time.time(), 'result':{
        'available':False, 'source_url':event['properties']['source_url'], 'title':'Do not use'}})
    write_cache('news-reader-expired', {'attempt':time.time()-31*86400, 'result':{
        'available':True, 'source_url':event['properties']['source_url'], 'title':'Expired headline'}})
    write_cache('other-cache', {'attempt':time.time(), 'result':{
        'available':True, 'source_url':event['properties']['source_url'], 'title':'Wrong cache namespace'}})
    enriched = analysis.enrich_cached_headlines([event])
    assert enriched[0]['properties']['article_title'].startswith('Nuevo ciberataque')
    assert 'article_title' not in event['properties']
    row = analysis.analyze([], enriched)['articles'][0]
    assert row['headline_available'] and row['headline_method'] == 'cached_public_reader'
    assert row['title'].startswith('Nuevo ciberataque') and 'cyber' in row['topics']
    assert row['date_kind'] == 'observed' and row['published_at'] is None


def test_ranking_preserves_publisher_family_counts():
    rows = [rss('a', publisher='BBC Mundo', publisher_group='BBC'),
            rss('b', publisher='BBC World', publisher_group='BBC')]
    result = analysis.analyze(rows, [])
    assert len(result['groups']) == 1
    assert result['groups'][0]['publisher_count'] == 1
    assert result['groups'][0]['publisher_groups'] == ['BBC']


def test_rss_and_gdelt_bbc_articles_count_as_one_publisher_family():
    title = 'Ucrania denuncia un nuevo ataque militar ruso contra Kiev'
    article = rss('bbc', title, publisher='BBC Mundo', publisher_group='bbc',
                  source_url='https://www.bbc.com/mundo/articles/rss-story')
    event = gdelt(url='https://www.bbc.com/news/ucrania-denuncia-nuevo-ataque-militar-ruso-contra-kiev')
    result = analysis.analyze([article], [event])
    assert len(result['groups']) == 1
    assert result['groups'][0]['publisher_count'] == 1
    assert result['groups'][0]['publisher_groups'] == ['bbc']
    assert {row['publisher_group'] for row in result['articles']} == {'bbc'}
    assert analysis._publisher_family('https://www.rfi.fr/es/news') == analysis._publisher_family('https://www.france24.com/es/news')
    assert analysis._publisher_family('https://www.bbc.com.evil.test/story') == 'bbc.com.evil.test'
