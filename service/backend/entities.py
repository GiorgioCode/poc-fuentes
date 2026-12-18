"""Wikidata search and explicit, bounded relationship expansion."""
import re
from urllib.parse import urlencode

from .core import collection, feature

BASE = 'https://www.wikidata.org/w/api.php?'
RELATIONS = {'P31': 'Tipo de entidad', 'P17': 'País', 'P131': 'Ubicación administrativa',
    'P127': 'Propietario', 'P137': 'Operador', 'P361': 'Forma parte de', 'P749': 'Organización matriz',
    'P355': 'Subsidiaria', 'P159': 'Sede', 'P112': 'Fundador'}


def value_in_language(values):
    return (values.get('es') or values.get('en') or next(iter(values.values()), {})).get('value', '')


def check_error(data):
    if not isinstance(data, dict) or data.get('error'):
        raise ValueError('Wikidata no pudo completar la consulta')
    return data


async def search(http, query):
    params = {'action': 'wbsearchentities', 'search': query, 'language': 'es', 'uselang': 'es', 'format': 'json', 'limit': 10}
    data = check_error(await http.json(BASE+urlencode(params), ttl=86400))
    if not isinstance(data.get('search'), list):
        raise ValueError('Formato de búsqueda Wikidata inesperado')
    return {'items': [{'id': r['id'], 'name': r.get('label', r['id']), 'description': r.get('description', ''),
        'source_url': 'https://www.wikidata.org/wiki/'+r['id']} for r in data['search'] if re.fullmatch(r'Q[1-9]\d*', r.get('id', ''))]}


async def entity(http, qid):
    params = {'action': 'wbgetentities', 'ids': qid, 'props': 'labels|descriptions|claims', 'languages': 'es|en', 'format': 'json'}
    data = check_error(await http.json(BASE+urlencode(params), ttl=86400))
    root = data.get('entities', {}).get(qid)
    if not root or 'missing' in root:
        raise LookupError('Entidad Wikidata inexistente')
    claims, relationships, ids = root.get('claims', {}), [], set()
    for prop, name in RELATIONS.items():
        for claim in claims.get(prop, [])[:10]:
            if claim.get('rank') == 'deprecated':
                continue
            val = claim.get('mainsnak', {}).get('datavalue', {}).get('value')
            target = val.get('id') if isinstance(val, dict) else None
            if target and re.fullmatch(r'Q[1-9]\d*', target) and len(relationships) < 40:
                relationships.append({'property': prop, 'relation': name, 'target': target})
                ids.add(target)
    resolved = {}
    if ids:
        params.update(ids='|'.join(sorted(ids)), props='labels|descriptions')
        resolved = check_error(await http.json(BASE+urlencode(params), ttl=86400)).get('entities', {})
    for row in relationships:
        target = resolved.get(row['target'], {})
        row.update(name=value_in_language(target.get('labels', {})) or row['target'], source_url='https://www.wikidata.org/wiki/'+row['target'])
    name = value_in_language(root.get('labels', {})) or qid
    url = 'https://www.wikidata.org/wiki/'+qid
    points = []
    for claim in claims.get('P625', []):
        if claim.get('rank') == 'deprecated':
            continue
        val = claim.get('mainsnak', {}).get('datavalue', {}).get('value', {})
        if isinstance(val, dict) and str(val.get('globe', '')).endswith('/Q2'):
            points.append(feature(qid, val.get('longitude'), val.get('latitude'), {
                'id': qid, 'name': name, 'source_url': url, 'position_type': 'Coordenadas P625 publicadas por Wikidata',
                'coordinate_precision_degrees': val.get('precision')}))
            if points[-1]:
                break
    return {'id': qid, 'name': name, 'description': value_in_language(root.get('descriptions', {})),
        'source_url': url, 'relations': relationships, 'data': collection(points)}
