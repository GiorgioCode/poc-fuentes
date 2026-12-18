"""Local, explainable cross-source search and geographic news analysis.

Coordinates describe places named by a report or attributed by GDELT. They do
not establish where an incident happened, and never locate the publisher.
"""
import hashlib
import json
import math
import re
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timezone
from functools import lru_cache
from urllib.parse import unquote, urlparse

import geonamescache

from .news_topics import TOPICS, classify
from .news_trends import canonical
from .news_sources import SOURCES

MAX_ARTICLES = 5000
MAX_MAP_POINTS = 5000
LOCATION_NOTE = ('Localización automática orientativa: identifica lugares mencionados en la noticia o atribuidos '
                 'por GDELT; no verifica el lugar de los hechos ni la ubicación del medio.')
DATE_NOTE = ('Las fechas RSS son de publicación. Las fechas GDELT indican cuándo se indexó el registro; '
             'no prueban cuándo se publicó la noticia ni cuándo ocurrió el hecho.')

# English names and coordinates come from the bundled GeoNames gazetteer.
# Spanish aliases only name a country; they never supply coordinates.
COUNTRY_ES = {
    'AF':'Afganistán','AL':'Albania','DZ':'Argelia','AO':'Angola','AR':'Argentina','AM':'Armenia',
    'AU':'Australia','AT':'Austria','AZ':'Azerbaiyán','BH':'Baréin','BD':'Bangladés','BY':'Bielorrusia',
    'BE':'Bélgica','BZ':'Belice','BJ':'Benín','BO':'Bolivia','BA':'Bosnia y Herzegovina','BW':'Botsuana',
    'BR':'Brasil','BG':'Bulgaria','BF':'Burkina Faso','BI':'Burundi','KH':'Camboya','CM':'Camerún',
    'CA':'Canadá','CF':'República Centroafricana','TD':'Chad','CL':'Chile','CN':'China','CO':'Colombia',
    'CG':'República del Congo','CD':'República Democrática del Congo','CR':'Costa Rica','CI':'Costa de Marfil',
    'HR':'Croacia','CU':'Cuba','CY':'Chipre','CZ':'Chequia','DK':'Dinamarca','DJ':'Yibuti',
    'DO':'República Dominicana','EC':'Ecuador','EG':'Egipto','SV':'El Salvador','GQ':'Guinea Ecuatorial',
    'ER':'Eritrea','EE':'Estonia','ET':'Etiopía','FI':'Finlandia','FR':'Francia','GA':'Gabón',
    'GM':'Gambia','GE':'Georgia','DE':'Alemania','GH':'Ghana','GR':'Grecia','GT':'Guatemala','GN':'Guinea',
    'GW':'Guinea-Bisáu','GY':'Guyana','HT':'Haití','HN':'Honduras','HU':'Hungría','IS':'Islandia',
    'IN':'India','ID':'Indonesia','IR':'Irán','IQ':'Irak','IE':'Irlanda','IL':'Israel','IT':'Italia',
    'JM':'Jamaica','JP':'Japón','JO':'Jordania','KZ':'Kazajistán','KE':'Kenia','KP':'Corea del Norte',
    'KR':'Corea del Sur','KW':'Kuwait','KG':'Kirguistán','LA':'Laos','LV':'Letonia','LB':'Líbano',
    'LS':'Lesoto','LR':'Liberia','LY':'Libia','LT':'Lituania','LU':'Luxemburgo','MG':'Madagascar',
    'MW':'Malaui','MY':'Malasia','ML':'Malí','MT':'Malta','MR':'Mauritania','MX':'México','MD':'Moldavia',
    'MN':'Mongolia','ME':'Montenegro','MA':'Marruecos','MZ':'Mozambique','MM':'Myanmar','NA':'Namibia',
    'NP':'Nepal','NL':'Países Bajos','NZ':'Nueva Zelanda','NI':'Nicaragua','NE':'Níger','NG':'Nigeria',
    'MK':'Macedonia del Norte','NO':'Noruega','OM':'Omán','PK':'Pakistán','PS':'Palestina','PA':'Panamá',
    'PG':'Papúa Nueva Guinea','PY':'Paraguay','PE':'Perú','PH':'Filipinas','PL':'Polonia','PT':'Portugal',
    'QA':'Catar','RO':'Rumania','RU':'Rusia','RW':'Ruanda','SA':'Arabia Saudita','SN':'Senegal',
    'RS':'Serbia','SL':'Sierra Leona','SG':'Singapur','SK':'Eslovaquia','SI':'Eslovenia','SO':'Somalia',
    'ZA':'Sudáfrica','SS':'Sudán del Sur','ES':'España','LK':'Sri Lanka','SD':'Sudán','SR':'Surinam',
    'SE':'Suecia','CH':'Suiza','SY':'Siria','TW':'Taiwán','TJ':'Tayikistán','TZ':'Tanzania',
    'TH':'Tailandia','TL':'Timor Oriental','TG':'Togo','TT':'Trinidad y Tobago','TN':'Túnez',
    'TR':'Turquía','TM':'Turkmenistán','UG':'Uganda','UA':'Ucrania','AE':'Emiratos Árabes Unidos',
    'GB':'Reino Unido','US':'Estados Unidos','UY':'Uruguay','UZ':'Uzbekistán','VE':'Venezuela',
    'VN':'Vietnam','YE':'Yemen','ZM':'Zambia','ZW':'Zimbabue',
}
COUNTRY_ALIASES = {
    'US':['United States','United States of America','Estados Unidos de América','EE UU','EE. UU.','EE.UU.','USA'],
    'GB':['United Kingdom','Gran Bretaña','Britain','Great Britain'],
    'RU':['Russian Federation','Federación Rusa'], 'CZ':['República Checa','Czech Republic'],
    'IR':['Iran','Islamic Republic of Iran'], 'SY':['Syrian Arab Republic'],
    'BO':['Bolivia'], 'VE':['Venezuela'], 'TW':['Taiwan'],
    'PS':['Palestinian Territories','Territorios Palestinos'], 'NL':['Holanda'],
    'TR':['Türkiye','Turkiye'], 'MM':['Birmania','Burma'], 'CV':['Cabo Verde'],
}
CITY_ALIASES = {
    'Moscow':['Moscú'], 'Saint Petersburg':['San Petersburgo'], 'Kyiv':['Kiev','Kíev'],
    'Beijing':['Pekín','Peking'], 'New York City':['Nueva York','New York'],
    'London':['Londres'], 'Rome':['Roma'], 'Lisbon':['Lisboa'], 'Warsaw':['Varsovia'],
    'Vienna':['Viena'], 'Prague':['Praga'], 'Athens':['Atenas'], 'Cairo':['El Cairo'],
    'Jerusalem':['Jerusalén'], 'Tehran':['Teherán'], 'Damascus':['Damasco'], 'Baghdad':['Bagdad'],
    'Tokyo':['Tokio'], 'Seoul':['Seúl'], 'New Delhi':['Nueva Delhi'], 'Copenhagen':['Copenhague'],
    'Brussels':['Bruselas'], 'Munich':['Múnich'], 'Cologne':['Colonia'], 'Hamburg':['Hamburgo'],
    'Istanbul':['Estambul'], 'Stockholm':['Estocolmo'], 'Nicosia':['Nicosia'],
    'Gaza':['Gaza'], 'Gaza Strip':['Franja de Gaza'], 'Riyadh':['Riad'], 'Dhaka':['Daca'],
    'Addis Ababa':['Adís Abeba'], 'Cape Town':['Ciudad del Cabo'], 'Beirut':['Beirut'],
    'Washington, D.C.':['Washington','Washington DC','Washington D.C.'],
}


def normalized(value):
    value = ''.join(c for c in unicodedata.normalize('NFKD', str(value or '').casefold())
                    if not unicodedata.combining(c))
    return ' '.join(re.findall(r'[^\W_]+', value))


def _array(value):
    if isinstance(value, (list, tuple, set)):
        return list(value)
    return []


def _stamp(value):
    try:
        stamp = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return stamp.timestamp()
    except (ValueError, TypeError, OverflowError):
        return None


def _canonical(url):
    value = canonical(url)
    if not value:
        return None
    parsed = urlparse(value)
    host = (parsed.hostname or '').removeprefix('www.')
    return host + parsed.path.rstrip('/') + ('?' + parsed.query if parsed.query else '')


def _publisher_family(url):
    host = (urlparse(url).hostname or '').lower()
    for source in SOURCES:
        if any(host == known or host.endswith('.' + known) for known in source['hosts']):
            return source.get('publisher_group') or source['id']
    return host.removeprefix('www.')


@lru_cache(maxsize=1)
def gazetteer():
    cache = geonamescache.GeonamesCache()
    countries = cache.get_countries()
    cities = cache.get_cities()
    country_names, city_names, by_country = {}, defaultdict(list), defaultdict(list)
    for code, row in countries.items():
        for name in [row['name'], COUNTRY_ES.get(code), *COUNTRY_ALIASES.get(code, [])]:
            if name and len(normalized(name)) > 2:
                country_names[normalized(name)] = code
    capitals = {row['capital'] for row in countries.values()}
    for city in cities.values():
        by_country[city['countrycode']].append(city)
        if city['population'] < 250000 and city['name'] not in capitals:
            continue
        for name in [city['name'], *CITY_ALIASES.get(city['name'], [])]:
            if len(normalized(name)) > 3:
                city_names[normalized(name)].append(city)
    # Representative country markers are derived from the gazetteer's settlement
    # coordinates, using population-weighted spherical centroids. They are never
    # described as incident locations or country geographic centroids.
    centers = {}
    for code, rows in by_country.items():
        x = y = z = 0.0
        for city in rows:
            lat, lon = math.radians(city['latitude']), math.radians(city['longitude'])
            weight = max(city['population'], 1)
            x += weight * math.cos(lat) * math.cos(lon)
            y += weight * math.cos(lat) * math.sin(lon)
            z += weight * math.sin(lat)
        centers[code] = (math.degrees(math.atan2(z, math.hypot(x, y))), math.degrees(math.atan2(y, x)))
    country_pattern = re.compile(r'(?<!\w)(?:' + '|'.join(re.escape(k) for k in sorted(country_names, key=len, reverse=True)) + r')(?!\w)')
    city_pattern = re.compile(r'(?<!\w)(?:' + '|'.join(re.escape(k) for k in sorted(city_names, key=len, reverse=True)) + r')(?!\w)')
    return countries, country_names, city_names, centers, country_pattern, city_pattern


@lru_cache(maxsize=8192)
def infer_locations(text):
    """Infer only explicit names in article text; domains and actors are excluded."""
    countries, country_names, city_names, centers, country_pattern, city_pattern = gazetteer()
    original = str(text)
    case_text = ' '.join(re.findall(r'[^\W_]+', ''.join(c for c in unicodedata.normalize('NFKD', original)
                            if not unicodedata.combining(c))))
    text = normalized(text)
    country_codes = {country_names[match.group()] for match in country_pattern.finditer(text)
                     if match.group() != 'reunion' or re.search(r'\bRéunion\b|(?i:\bisla de (?:la )?reuni[oó]n\b)', original)}
    locations, seen = [], set()
    for match in city_pattern.finditer(text):
        if not case_text[match.start():match.start()+1].isupper():
            # City names are proper nouns. This rejects e.g. "música latina"
            # matching the Madrid district named Latina in GeoNames.
            continue
        options = city_names[match.group()]
        local = [city for city in options if city['countrycode'] in country_codes]
        options = sorted(local or options, key=lambda city: city['population'], reverse=True)
        city = options[0]
        if match.group() in {'la paz', 'victoria', 'nice', 'reading', 'bath', 'mobile'} and not local:
            # These names also occur as ordinary words, especially in Spanish
            # political headlines. A capitalized place after a locative phrase
            # is evidence; a victory or a call for peace is not.
            mention = re.escape(city['name']).replace(r'\ ', r'\s+')
            if not re.search(r'(?i:\b(?:en|in|desde|from|ciudad de|city of)\s+)' + mention + r'\b', original):
                continue
        # Avoid assigning a common city name to an arbitrary country.
        if not local and len({c['countrycode'] for c in options}) > 1 and city['population'] < 10 * options[1]['population']:
            continue
        if city['geonameid'] in seen:
            continue
        seen.add(city['geonameid'])
        code = city['countrycode']
        locations.append({'name':city['name'], 'country_code':code,
            'country':COUNTRY_ES.get(code, countries.get(code, {}).get('name', code)),
            'lat':city['latitude'], 'lon':city['longitude'], 'method':'text_city',
            'precision':'city', 'approximate':True,
            'note':'Ciudad mencionada en titular o resumen; centro de ciudad de GeoNames, no lugar verificado del hecho.'})
    mapped = {location['country_code'] for location in locations}
    for code in sorted(country_codes - mapped):
        lat, lon = centers.get(code, (None, None))
        locations.append({'name':COUNTRY_ES.get(code, countries[code]['name']), 'country_code':code,
            'country':COUNTRY_ES.get(code, countries[code]['name']), 'lat':lat, 'lon':lon,
            'method':'text_country', 'precision':'country', 'approximate':True,
            'note':'País mencionado. Marcador representativo de sus asentamientos GeoNames, ponderado por población; no ubica el hecho.'})
    return locations[:12]


def _gdelt_location(feature):
    props = feature.get('properties') or {}
    geometry = feature.get('geometry') or {}
    point = geometry.get('coordinates')
    if geometry.get('type') != 'Point' or not isinstance(point, (list, tuple)) or len(point) < 2:
        return None
    lon, lat = point[:2]
    if isinstance(lat, bool) or isinstance(lon, bool) or not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        return None
    if not math.isfinite(lat) or not math.isfinite(lon) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
        return None
    name = str(props.get('location') or 'Lugar atribuido por GDELT')
    inferred = infer_locations(name)
    code = str(props.get('country_code') or '').upper()
    countries = gazetteer()[0]
    if code not in countries:
        codes = {item['country_code'] for item in inferred}
        code = next(iter(codes)) if len(codes) == 1 else ''
    return {'name':name, 'country_code':code,
        'country':COUNTRY_ES.get(code, countries.get(code, {}).get('name', 'Sin país identificado')),
        'lat':lat, 'lon':lon, 'method':'gdelt_event', 'precision':'event_place', 'approximate':True,
        'note':'Coordenadas publicadas por GDELT para el lugar atribuido al evento; extracción automática sin verificar.'}


def _location_key(location):
    return location['lat'], location['lon'], location['method']


def enrich_cached_headlines(features):
    """Add previously extracted public headlines without fetching any article.

    The source URL must match a registered feature. A successful reader cache is
    evidence of extracted text, not independent verification of the reporting.
    """
    from . import core
    rows = list(features)[:MAX_ARTICLES]
    wanted = {_canonical((row.get('properties') or {}).get('source_url')) for row in rows}
    headlines = {}
    for index, path in enumerate(core.CACHE_DIR.glob('news-reader-*.json')):
        if index >= MAX_ARTICLES:
            break
        try:
            if path.stat().st_size > 2_000_000:
                continue
            cached = json.loads(path.read_text())
            if not 0 <= time.time() - float(cached.get('attempt', 0)) <= 30 * 86400:
                continue
            result = cached.get('result') or {}
            key = _canonical(result.get('source_url'))
            title = result.get('title')
            if result.get('available') is True and key in wanted and isinstance(title, str) and title.strip():
                headlines[key] = title.strip()[:600]
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    return [{**row, 'properties':{**(row.get('properties') or {}),
        'article_title':headlines[_canonical((row.get('properties') or {}).get('source_url'))],
        'headline_method':'cached_public_reader'}}
        if _canonical((row.get('properties') or {}).get('source_url')) in headlines else row for row in rows]


def _search_text(article):
    return normalized(' '.join([
        str(article.get(key) or '') for key in ('title','summary','actors','publisher')
    ] + [unquote(urlparse(article['source_url']).path)]
      + [TOPICS.get(topic, topic) for topic in article['topics']]
      + [location['name'] + ' ' + location['country'] for location in article['locations']]))


def _query_terms(query):
    # Quoted phrases retain word order. Other words are AND terms.
    return [normalized(quoted or word) for quoted, word in re.findall(r'"([^"]+)"|(\S+)', str(query)[:300])
            if normalized(quoted or word)]


def _facets(articles):
    countries, topics, publishers = Counter(), Counter(), Counter()
    names = {}
    for article in articles:
        topics.update(set(article['topics']))
        publishers[article['publisher']] += 1
        codes = set()
        for location in article['locations']:
            if location['country_code']:
                codes.add(location['country_code'])
                names[location['country_code']] = location['country']
        countries.update(codes)
    def rows(counts, labels):
        return [{'value':value, 'label':labels.get(value, value), 'count':count}
                for value, count in sorted(counts.items(), key=lambda pair:(-pair[1], labels.get(pair[0], pair[0])))]
    return {'countries':rows(countries, names), 'topics':rows(topics, TOPICS), 'publishers':rows(publishers, {})}


def analyze(rss_articles, gdelt_features, q='', topics=None, country='', located_only=False, hours=24):
    """Unify registered catalogs, search, rank coverage, and produce a map locally.

    ``topics=None`` means no restriction; ``topics=[]`` selects no articles.
    No network access, publisher requests, or remote geocoding occur here.
    """
    now = time.time()
    hours = min(720, max(1, int(hours)))
    records, gdelt_count = {}, 0
    for source in list(rss_articles)[:MAX_ARTICLES]:
        url = canonical(source.get('source_url'))
        key = _canonical(url)
        stamp = _stamp(source.get('published_at'))
        if not key or stamp is None or not 0 <= now - stamp <= hours * 3600:
            continue
        title = str(source.get('title') or source.get('name') or '').strip()
        if not title:
            continue
        if key in records:
            continue
        row = {**source, 'source_url':url, 'title':title, 'name':title,
            'id':str(source.get('id') or 'rss-' + hashlib.sha256(key.encode()).hexdigest()[:24]),
            'news_catalog':'rss', 'publisher':source.get('publisher') or urlparse(url).hostname,
            'publisher_group':source.get('publisher_group') or _publisher_family(url),
            'topics':list(dict.fromkeys(_array(source.get('topics')) + list(classify({'actors':title + ' ' + str(source.get('summary') or ''), 'source_url':url})))),
            'locations':[], 'observed_at':None, 'date_kind':'published', 'date_at':source['published_at'],
            'record_count':0, 'origin_sources':['rss'], 'actors':str(source.get('actors') or ''), 'headline_available':True}
        row['date_at'] = datetime.fromtimestamp(stamp, timezone.utc).isoformat()
        records[key] = row
    for source in list(gdelt_features)[:MAX_ARTICLES]:
        props = source.get('properties') or {}
        url = canonical(props.get('source_url'))
        key = _canonical(url)
        observed = props.get('observed_at')
        stamp = _stamp(observed)
        if not key or stamp is None or not 0 <= now - stamp <= hours * 3600:
            continue
        if key not in records:
            if len(records) >= MAX_ARTICLES:
                continue
            host = urlparse(url).hostname or 'fuente'
            extracted_title = props.get('article_title')
            extracted_title = extracted_title.strip()[:600] if isinstance(extracted_title, str) else ''
            title = extracted_title or 'Noticia indexada por GDELT · ' + host
            records[key] = {'id':str(props.get('id') or source.get('id') or 'gdelt-' + hashlib.sha256(key.encode()).hexdigest()[:24]),
                'news_catalog':'gdelt', 'title':title, 'name':title,
                'summary':'Titular extraído previamente del HTML público del medio.' if extracted_title else 'Sin titular verificado; puede consultar el artículo original.',
                'source_url':url, 'publisher':host, 'publisher_group':_publisher_family(url),
                'published_at':None, 'observed_at':observed,
                'date_kind':'observed', 'date_at':datetime.fromtimestamp(stamp, timezone.utc).isoformat(), 'topics':[], 'locations':[], 'record_count':0,
                'origin_sources':['gdelt'], 'actors':'', 'headline_available':bool(extracted_title),
                'headline_method':props.get('headline_method') or ('public_reader' if extracted_title else 'unavailable')}
        row = records[key]
        gdelt_count += 1
        row['record_count'] += 1
        if 'gdelt' not in row['origin_sources']:
            row['origin_sources'].append('gdelt')
        if not row['observed_at'] or _stamp(row['observed_at']) < stamp:
            row['observed_at'] = observed
            if row['date_kind'] == 'observed':
                row['date_at'] = datetime.fromtimestamp(stamp, timezone.utc).isoformat()
        topic_props = {**props, 'actors':str(props.get('actors') or '') + (' ' + row['title'] if row['headline_available'] else '')}
        row['topics'] = list(dict.fromkeys(row['topics'] + _array(props.get('topics')) + list(classify(topic_props))))
        if props.get('actors') and props['actors'] not in row['actors']:
            row['actors'] = (row['actors'] + ' / ' + str(props['actors'])).strip(' /')[:3000]
        row['actor_types'] = list(dict.fromkeys(_array(row.get('actor_types')) + _array(props.get('actor_types'))))
        row['actor_countries'] = list(dict.fromkeys(_array(row.get('actor_countries')) + _array(props.get('actor_countries'))))
        row['topic_evidence'] = _array(row.get('topic_evidence')) + [e for e in _array(props.get('topic_evidence')) if e not in _array(row.get('topic_evidence'))]
        location = _gdelt_location(source)
        if location and _location_key(location) not in {_location_key(item) for item in row['locations']}:
            row['locations'].append(location)
    articles = list(records.values())
    for article in articles:
        if not article['locations'] and article['news_catalog'] == 'rss':
            article['locations'] = infer_locations(article['title'] + ' ' + str(article.get('summary') or ''))
        article['location_status'] = 'located' if any(location['lat'] is not None for location in article['locations']) else 'unlocated'
    query = _query_terms(q)
    selected = None if topics is None else set(topics)
    articles = [article for article in articles
                if (selected is None or selected.intersection(article['topics']))
                and all(term in _search_text(article) for term in query)]
    facets = _facets(articles)
    country = str(country or '').upper()
    if country:
        articles = [article for article in articles if country in {location['country_code'] for location in article['locations']}]
    if located_only:
        articles = [article for article in articles if article['location_status'] == 'located']
    articles.sort(key=lambda article:(article['date_at'], article['id']), reverse=True)
    # rank() expects publication times. Copies carry activity times internally,
    # then every returned article is restored so observed dates remain explicit.
    from .news_trends import rank
    proxies = []
    for article in articles:
        title = article['title'] if article['headline_available'] else unquote(urlparse(article['source_url']).path).replace('-', ' ').replace('_', ' ')
        proxies.append({**article, 'published_at':article['date_at'], 'title':title or article['title']})
    by_url = {article['source_url']:article for article in articles}
    groups = rank(proxies, now, hours)
    for group in groups:
        group['articles'] = [by_url[item['source_url']] for item in group['articles']]
        headline = next((item for item in group['articles'] if item['headline_available']), group['articles'][0])
        group['title'] = headline['title']
        kinds = {item['date_kind'] for item in group['articles']}
        group['date_kind'] = next(iter(kinds)) if len(kinds) == 1 else 'mixed'
        group['located_count'] = sum(item['location_status'] == 'located' for item in group['articles'])
    points = []
    point_count = 0
    for article in articles:
        for index, location in enumerate(article['locations']):
            if location['lat'] is None or location['lon'] is None:
                continue
            point_count += 1
            if len(points) >= MAX_MAP_POINTS:
                continue
            props = {key:article.get(key) for key in ('id','news_catalog','source_url','name','title','summary','topics','publisher','published_at','observed_at','date_kind','date_at','record_count','headline_available')}
            props.update(location=location['name'], country_code=location['country_code'], country=location['country'],
                         method=location['method'], precision=location['precision'], position_type=location['note'], approximate=True)
            points.append({'type':'Feature', 'id':article['id'] + ':' + str(index),
                'geometry':{'type':'Point', 'coordinates':[location['lon'], location['lat']]}, 'properties':props})
    located = sum(article['location_status'] == 'located' for article in articles)
    return {'articles':articles, 'groups':groups, 'map':{'type':'FeatureCollection','features':points}, 'facets':facets,
        'summary':{'article_count':len(articles), 'located_count':located, 'unlocated_count':len(articles)-located,
            'map_point_count':len(points), 'map_truncated':point_count > len(points), 'group_count':len(groups),
            'gdelt_records':sum(article['record_count'] for article in articles),
            'catalog_count':len(records), 'query':str(q)[:300], 'window_hours':hours,
            'location_note':LOCATION_NOTE, 'date_note':DATE_NOTE,
            'note':'Ranking por cobertura de medios y similitud de titulares o enlaces; no mide audiencia ni verifica hechos. ' + LOCATION_NOTE}}
