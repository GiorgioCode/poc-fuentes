"""Public events, connectivity, space-weather and vulnerability adapters."""
import asyncio
import csv
import io
import re
import time
import zipfile
from collections import Counter
from datetime import datetime, timezone

from .core import collection, feature, iso, number, public_url, read_cache
from .news_topics import annotate_topics

KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'
COUNTRIES_URL = 'https://raw.githubusercontent.com/google/dspl/master/samples/google/canonical/countries.csv'


def parse_gdelt(text):
    points, invalid = [], 0
    for row in csv.reader(io.StringIO(text), delimiter='\t'):
        if len(row) != 61:
            if row:
                invalid += 1
            continue
        if not row[0].isdigit() or not re.fullmatch(r'\d{14}', row[59]):
            invalid += 1
            continue
        try:
            observed = iso(datetime.strptime(row[59], '%Y%m%d%H%M%S').replace(tzinfo=timezone.utc))
            event_date = datetime.strptime(row[1], '%Y%m%d').date().isoformat()
        except ValueError:
            invalid += 1
            continue
        url = public_url(row[60])
        if not url:
            invalid += 1
            continue
        actors = ' / '.join(v for v in (row[6], row[16]) if v)
        point = feature(row[0], row[57], row[56], {
            'name': f'{row[52]} · {actors or "Evento CAMEO " + row[26]}',
            'event_code': row[26], 'event_root': row[28], 'actors': actors,
            'actor_types': sorted({v for v in [*row[12:15], *row[22:25]] if v}),
            'actor_countries': sorted({v for v in (row[7], row[17]) if v}),
            'event_date': event_date, 'observed_at': observed, 'location': row[52],
            'mentions': row[31], 'article_count': row[33], 'source_url': url,
            'position_type': 'Lugar atribuido al evento por GDELT; extracción automática de noticias',
        })
        if point:
            points.append(point)
        else:
            invalid += 1
    return points, invalid


async def gdelt(http):
    # GEO API is not required: use the official 15-minute Events export instead.
    index = await http.text('https://data.gdeltproject.org/gdeltv2/lastupdate.txt', ttl=900)
    match = re.search(r'https?://data\.gdeltproject\.org/gdeltv2/(\d{14}\.export\.CSV\.zip)', index)
    if not match:
        raise ValueError('Índice GDELT sin archivo Events reconocido')
    url = 'https://data.gdeltproject.org/gdeltv2/' + match[1]
    archive = zipfile.ZipFile(io.BytesIO(await http.binary(url)))
    members = archive.infolist()
    if len(members) != 1 or members[0].file_size > 25_000_000:
        raise ValueError('Archivo GDELT inesperado o demasiado grande')
    points, skipped = parse_gdelt(archive.read(members[0]).decode('utf-8-sig'))
    previous = read_cache('layer-gdelt') or {}
    old = previous.get('payload', {}).get('data', {}).get('features', [])
    merged = {p['properties']['id']: p for p in [*old, *points]}
    cutoff = iso(time.time()-86400)
    recent = sorted((p for p in merged.values() if p['properties'].get('observed_at', '') >= cutoff),
        key=lambda p: p['properties']['observed_at'], reverse=True)[:5000]
    counts = Counter(p['properties']['source_url'] for p in recent)
    for point in recent:
        point['properties']['related_event_count'] = counts[point['properties']['source_url']]
    return annotate_topics({'data': collection(recent), 'batch_url': url,
        'note': f'Último lote de 15 minutos y hasta 24 h acumuladas localmente; {skipped} filas sin ubicación/datos válidos excluidas. Correlación por URL de noticia, sin inferir causalidad.',
        'articles': [{'url': url, 'events': count} for url, count in counts.most_common(100)]})


def parse_kp(data):
    if not isinstance(data, list):
        raise ValueError('Formato Kp inesperado')
    # SWPC changed to objects in March 2026; also accept archived tabular data.
    if data and isinstance(data[0], list):
        data = [dict(zip(data[0], row)) for row in data[1:]]
    series = []
    for row in data:
        try:
            kp = number(row.get('Kp', row.get('kp_index')))
            stamp = iso(row.get('time_tag')) if row.get('time_tag') else None
            if 0 <= kp <= 9 and stamp:
                series.append({'time': stamp, 'kp': kp})
        except (ValueError, TypeError, AttributeError):
            continue
    if not series:
        raise ValueError('No hay observaciones Kp válidas')
    return sorted(series, key=lambda r: r['time'])[-56:]


async def spaceweather(http):
    kp = parse_kp(await http.json('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'))
    extra = await asyncio.gather(http.json('https://services.swpc.noaa.gov/products/alerts.json'),
        http.json('https://services.swpc.noaa.gov/products/noaa-scales.json'), return_exceptions=True)
    alerts, scales = extra
    items = []
    if isinstance(alerts, list):
        items = sorted(({'id': str(i), 'name': r.get('product_id', 'SWPC'),
            'observed_at': iso(r.get('issue_datetime')) if r.get('issue_datetime') else None,
            'description': str(r.get('message', ''))[:30000], 'source_url': 'https://www.swpc.noaa.gov/products/alerts-watches-and-warnings'}
            for i, r in enumerate(alerts) if isinstance(r, dict)), key=lambda r: r['observed_at'] or '', reverse=True)[:40]
    summary = {'kp': kp[-1]['kp'], 'observed_at': kp[-1]['time']}
    if isinstance(scales, dict) and isinstance(scales.get('0'), dict):
        current = scales['0']
        summary.update({key: current.get(key, {}).get('Scale') for key in ('G', 'R', 'S')})
        summary['scales_at'] = iso(current.get('DateStamp', '')+'T'+current.get('TimeStamp', ''))
    diagnostics = [str(r)[:300] for r in extra if isinstance(r, Exception)]
    return {'summary': summary, 'history': kp, 'items': items, 'partial': bool(diagnostics),
        'diagnostics': [{'source': 'SWPC', 'error': message} for message in diagnostics],
        'note': 'Indicador planetario sin ubicación puntual. Kp observado en intervalos de 3 h; G/R/S publicados por NOAA. Boletines recientes: su presencia no implica que sigan vigentes.'}


def parse_ioda(data, centers):
    if not isinstance(data, dict) or data.get('error') or not isinstance(data.get('data'), list):
        raise ValueError('Respuesta IODA inválida: '+str(data.get('error') if isinstance(data, dict) else '')[:200])
    latest = {}
    for row in data['data']:
        entity = row.get('entity') or {}
        code, source = str(entity.get('code', '')).upper(), row.get('datasource')
        if entity.get('type') != 'country' or source not in ('bgp', 'ping-slash24'):
            continue
        try:
            stamp = number(row.get('time'))
        except (ValueError, TypeError):
            continue
        key = (code, source)
        if stamp > latest.get(key, {}).get('time', -1):
            latest[key] = {**row, 'time': stamp}
    by_country = {}
    for (code, _), row in latest.items():
        if str(row.get('level', '')).lower() not in ('normal', 'none', ''):
            by_country.setdefault(code, []).append(row)
    points, unlocated = [], 0
    for code, signals in by_country.items():
        loc = centers.get(code)
        if not loc:
            unlocated += 1
            continue
        details = []
        for row in signals:
            drop = None
            try:
                baseline = number(row.get('historyValue'))
                drop = round(100*(1-number(row.get('value'))/baseline), 1) if baseline > 0 else None
            except (ValueError, TypeError):
                pass
            details.append({'source': row['datasource'], 'level': row.get('level'), 'drop_percent': drop, 'observed_at': iso(row['time'])})
        stamp = max(r['time'] for r in signals)
        points.append(feature(code, loc['longitude'], loc['latitude'], {
            'name': signals[0]['entity'].get('name', code), 'country': code, 'approximate': True,
            'signal_count': len(signals), 'signals': details, 'observed_at': iso(stamp),
            'position_type': 'Referencia geográfica del país, no ubicación exacta del corte',
            'description': 'Anomalía de conectividad detectada por IODA; no prueba un corte total ni su causa.',
            'source_url': f'https://ioda.inetintel.cc.gatech.edu/country/{code}'}))
    return collection(points), unlocated


async def ioda(http):
    now = int(time.time()//300*300)
    url = f'https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from={now-86400}&until={now}&entityType=country&limit=1000'
    data = await http.json(url)
    text = await http.text(COUNTRIES_URL, ttl=2592000)
    centers = {r['country']: r for r in csv.DictReader(io.StringIO(text)) if r.get('latitude') and r.get('longitude')}
    points, missing = parse_ioda(data, centers)
    return {'data': points, 'partial': len(data['data']) >= 1000 or bool(missing),
        'note': f'Última alerta por país y señal en 24 h (BGP/sondeo activo). Recuperaciones normales eliminan la alerta de esa señal. {missing} países sin referencia geográfica excluidos. La caída de una señal no equivale al porcentaje de usuarios desconectados.'}


async def kev(http):
    data = await http.json(KEV_URL)
    if not isinstance(data, dict) or not isinstance(data.get('vulnerabilities'), list):
        raise ValueError('Catálogo KEV inválido')
    items = []
    for row in data['vulnerabilities']:
        cve = str(row.get('cveID', ''))
        if not re.fullmatch(r'CVE-\d{4}-\d{4,}', cve):
            continue
        items.append({'id': cve, 'name': row.get('vulnerabilityName', cve), 'vendor': row.get('vendorProject'),
            'product': row.get('product'), 'description': row.get('shortDescription'), 'date_added': row.get('dateAdded'),
            'due_date': row.get('dueDate'), 'required_action': row.get('requiredAction'),
            'ransomware': row.get('knownRansomwareCampaignUse'), 'notes': row.get('notes'),
            'source_url': f'https://nvd.nist.gov/vuln/detail/{cve}'})
    items.sort(key=lambda r: (r.get('date_added') or '', r['id']), reverse=True)
    return {'items': items, 'summary': {'version': data.get('catalogVersion'), 'released_at': data.get('dateReleased'), 'total': len(items)},
        'note': 'Catálogo de vulnerabilidades explotadas conocidas. Sin coordenadas intrínsecas: no representa víctimas, ataques activos ni su ubicación.'}


async def wikidata(http):
    return {'tool': 'wikidata', 'note': 'Búsqueda de entidades y relaciones bajo demanda. Sólo se ubican en el mapa entidades con coordenadas terrestres P625 publicadas; coincidencias de nombre requieren selección del usuario.'}


ADAPTERS = {'gdelt': gdelt, 'spaceweather': spaceweather, 'ioda': ioda, 'kev': kev, 'wikidata': wikidata}
