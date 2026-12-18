"""Public regional AIS from Fintraffic; no credentials or inferred positions."""
import re

from .core import collection, feature, iso, number

BASE = 'https://meri.digitraffic.fi/api/ais/v1/'
HEADERS = {'Digitraffic-User':'CapasExternasPoC/0.1', 'Accept-Encoding':'gzip'}
NAVIGATION = {0:'En navegación a motor', 1:'Fondeado', 2:'Sin gobierno', 3:'Maniobra restringida',
    4:'Restringido por calado', 5:'Amarrado', 6:'Varado', 7:'Pescando', 8:'En navegación a vela',
    11:'Remolcando por popa', 12:'Empujando o remolcando al costado', 14:'Dispositivo AIS de emergencia', 15:'Sin estado publicado'}


def optional_number(value, low, high):
    try:
        result = number(value)
        return result if low <= result <= high else None
    except (TypeError, ValueError):
        return None


def normalize_vessels(locations, metadata):
    if not isinstance(locations, dict) or not isinstance(locations.get('features'), list):
        raise ValueError('Formato de posiciones AIS inesperado')
    names = {str(row.get('mmsi')):row for row in metadata if isinstance(row, dict)}
    points = {}
    for row in locations['features']:
        p, geometry = row.get('properties') or {}, row.get('geometry') or {}
        mmsi = str(p.get('mmsi') or row.get('mmsi') or '')
        if not re.fullmatch(r'[1-9][0-9]{8}', mmsi) or geometry.get('type') != 'Point':
            continue
        coords = geometry.get('coordinates') or []
        if len(coords) < 2:
            continue
        meta = names.get(mmsi, {})
        point = feature(mmsi, *coords[:2], {
            'name':meta.get('name') or 'Buque AIS '+mmsi, 'mmsi':mmsi,
            'imo':meta.get('imo'), 'call_sign':meta.get('callSign'), 'destination':meta.get('destination'),
            'vessel_type':meta.get('shipType'), 'nav_status':NAVIGATION.get(p.get('navStat'), 'Estado AIS '+str(p.get('navStat'))),
            'nav_status_code':p.get('navStat'), 'speed_knots':optional_number(p.get('sog'), 0, 102.2),
            'course_deg':optional_number(p.get('cog'), 0, 359.9), 'heading':optional_number(p.get('heading'), 0, 359),
            'observed_at':iso(p['timestampExternal']) if p.get('timestampExternal') is not None else None,
            'metadata_at':iso(meta['timestamp']) if meta.get('timestamp') is not None else None,
            'position_accuracy': 'Alta según AIS' if p.get('posAcc') is True else 'Baja según AIS' if p.get('posAcc') is False else 'No publicada',
            'position_type':'Posición AIS publicada; hora de recepción del registro',
            'provider':'Fintraffic / digitraffic.fi', 'attribution':'Fintraffic / digitraffic.fi · CC BY 4.0 · normalizado a GeoJSON del visor',
            'source_url':BASE+'locations?mmsi='+mmsi})
        if point and (mmsi not in points or (point['properties']['observed_at'] or '') > (points[mmsi]['properties']['observed_at'] or '')):
            points[mmsi] = point
    return collection(points.values())


async def vessels(http):
    locations = await http.json(BASE+'locations', ttl=60, headers=HEADERS, attempts=1)
    error = None
    try:
        metadata = await http.json(BASE+'vessels', ttl=3600, headers=HEADERS, attempts=1)
        if not isinstance(metadata, list):
            raise ValueError('Formato de metadatos AIS inesperado')
    except Exception as exc:
        metadata, error = [], str(exc)[:200]
    return {'data':normalize_vessels(locations, metadata), 'partial':bool(error),
        'source_updated_at':locations.get('dataUpdatedTime'),
        'note':'AIS regional de aguas finlandesas y su red receptora en el Báltico; no cobertura mundial. Clase A; el proveedor excluye pesqueros. '+
            'Fintraffic / digitraffic.fi · CC BY 4.0. Normalización de campos y unidades para el visor. '+
            ('Metadatos no disponibles; se conservan MMSI y posiciones. '+error if error else '')}
