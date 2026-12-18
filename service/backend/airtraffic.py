"""Regional ADS-B providers, isolated caches and persistent request budgets."""
import asyncio
import time
from datetime import datetime, timezone

import httpx

from .catalog import BY_ID
from .config import integer_setting, setting
from .core import collection, feature, iso, number, read_cache, write_cache

PROVIDERS = {
    'adsb_fi': {'name': 'adsb.fi · sin API key', 'url': 'https://adsb.fi/',
        'endpoint': 'https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{radius}',
        'aircraft_url': 'https://globe.adsb.fi/?icao=', 'terms': 'Datos adsb.fi para uso personal no comercial.'},
    'adsb_lol': {'name': 'adsb.lol · clave opcional', 'url': 'https://adsb.lol/',
        'endpoint': 'https://api.adsb.lol/v2/point/{lat}/{lon}/{radius}',
        'aircraft_url': 'https://adsb.lol/?icao=', 'terms': ''},
}

def normalize_aircraft(data, provider='adsb_lol'):
    if not isinstance(data, dict) or not isinstance(data.get('ac'), list):
        raise ValueError('Formato ADS-B inesperado')
    try:
        now = number(data.get('now'))
        if now > 1e11:
            now /= 1000
    except (ValueError, TypeError):
        now = None
    points = []
    for row in data['ac']:
        if not row.get('hex'):
            continue
        try:
            seen = max(0, number(row.get('seen_pos', 0)))
        except (ValueError, TypeError):
            seen = 0
        try:
            military = bool(int(row.get('dbFlags', 0)) & 1) if 'dbFlags' in row else None
        except (ValueError, TypeError):
            military = None
        category = row.get('category', '')
        points.append(feature(row['hex'], row.get('lon'), row.get('lat'), {
            'name': str(row.get('flight') or row.get('r') or row['hex']).strip(), 'registration': row.get('r'),
            'aircraft_type': row.get('t'), 'category': category, 'military': military,
            'classification': 'Militar' if military else 'Civil / no marcada militar' if military is False else 'Sin clasificación publicada',
            'altitude_ft': row.get('alt_baro'), 'speed_knots': row.get('gs'), 'heading': row.get('track'), 'course_deg': row.get('track'),
            'observed_at': iso(now-seen) if now is not None else None, 'position_type': row.get('type', 'Telemetría publicada'),
            'provider': PROVIDERS[provider]['name'],
            'source_url': PROVIDERS[provider]['aircraft_url']+str(row['hex'])}))
    return collection(points)


class AirTraffic:
    def __init__(self, http, provider='adsb_lol'):
        self.http = http
        self.provider_id, self.provider = provider, PROVIDERS[provider]
        self.key = setting('ADSB_LOL_API_KEY') if provider == 'adsb_lol' else ''
        self.interval = integer_setting('CAPAS_ADSBFI_MIN_INTERVAL', 60, 60, 3600) if provider == 'adsb_fi' else integer_setting('CAPAS_ADSB_MIN_INTERVAL', 180, 60, 3600)
        self.daily_limit = integer_setting('CAPAS_ADSBFI_DAILY_LIMIT', 1000) if provider == 'adsb_fi' else integer_setting('CAPAS_ADSB_DAILY_LIMIT', 450)
        self.last_key = 'layer-aircraft-regional-adsb-fi' if provider == 'adsb_fi' else 'layer-aircraft-regional'
        self.usage_key = 'adsb-fi-usage' if provider == 'adsb_fi' else 'adsb-usage'
        self.area_prefix = 'aircraft-adsb-fi-area-' if provider == 'adsb_fi' else 'aircraft-area-'
        self.lock = asyncio.Lock()
        self.last = read_cache(self.last_key) or {}

    def metadata(self, snapshot=None):
        snap = self.last if snapshot is None else snapshot
        has_data = 'payload' in snap
        stale = has_data and (bool(snap.get('error')) or time.time()-snap.get('success_ts', 0) > self.interval*2)
        state = 'stale' if stale else ('empty' if not snap['payload']['data']['features'] else 'ready') if has_data else 'unavailable' if snap.get('error') else 'not_loaded'
        return {**BY_ID['aircraft'], 'source': self.provider['name'], 'url': self.provider['url'],
            'interval': self.interval, 'state': state, 'stale': stale,
            'count': len(snap['payload']['data']['features']) if has_data else None, 'error': snap.get('error'),
            'fetched_at': snap.get('fetched_at'), 'attempted_at': snap.get('attempted_at')}

    async def get(self, lat=-34.6, lon=-58.4, radius=250):
        # Round to 0.1° to reuse nearby requests. Only one upstream request may
        # occur per interval, across all areas, tabs and restarts of this process.
        lat, lon, radius = round(lat, 1), round(lon, 1), int(radius)
        area = {'lat': lat, 'lon': lon, 'radius_nm': radius}
        cache_key = f'{self.area_prefix}{lat}-{lon}-{radius}'
        async with self.lock:
            snap = read_cache(cache_key) or {}
            now = time.time()
            usage = read_cache(self.usage_key) or {}
            today = datetime.now(timezone.utc).date().isoformat()
            if usage.get('day') != today:
                usage = {'day': today, 'used': 0, 'last_attempt': usage.get('last_attempt', 0)}
            retry = max(usage.get('last_attempt', 0)+self.interval, usage.get('blocked_until', 0))
            if usage['used'] >= self.daily_limit:
                retry = max(retry, datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()+86400)
            if now >= retry:
                usage.update(used=usage['used']+1, last_attempt=now)
                write_cache(self.usage_key, usage)  # charge attempts, even failures
                snap.update(attempted_at=iso())
                try:
                    data = await self.http.json(self.provider['endpoint'].format(lat=lat, lon=lon, radius=radius),
                        headers={'x-api-key': self.key} if self.key else {}, attempts=1)
                    snap.update(payload={'data': normalize_aircraft(data, self.provider_id), 'area': area}, success_ts=now, fetched_at=iso(), error=None)
                except Exception as exc:
                    if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 429:
                        try:
                            usage['blocked_until'] = now+max(self.interval, int(exc.response.headers.get('Retry-After', self.interval)))
                        except ValueError:
                            usage['blocked_until'] = now+self.interval
                        write_cache(self.usage_key, usage)
                    snap['error'] = str(exc)[:500] or type(exc).__name__
                write_cache(cache_key, snap)
            deferred = False
            if not snap:
                snap = dict(self.last)
                deferred = True
            self.last = snap
            write_cache(self.last_key, snap)
            retry = max(usage.get('last_attempt', 0)+self.interval, usage.get('blocked_until', 0), retry)
            return {'layer': self.metadata(snap), **snap.get('payload', {}), 'provider': self.provider_id, 'requested_area': area,
                'deferred': deferred, 'quota': {'used': usage['used'], 'limit': self.daily_limit, 'authenticated': bool(self.key), 'retry_at': iso(retry)},
                'note': ('Zona pendiente: se conserva la última zona obtenida. ' if deferred else '')+
                    f'Aeronaves recibidas dentro de {radius} millas náuticas del centro consultado; cobertura parcial. Límite local: {self.daily_limit} solicitudes/día, intervalo mínimo {self.interval} s. '+self.provider['terms']}
