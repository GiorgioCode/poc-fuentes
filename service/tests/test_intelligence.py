import asyncio
import csv
import io
import json
import time
import zipfile
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from backend.airtraffic import AirTraffic, normalize_aircraft
from backend.core import read_cache, write_cache
from backend.entities import entity, search
from backend.intelligence import gdelt, kev, parse_gdelt, parse_ioda, parse_kp, spaceweather


def event_row(identifier='1', stamp=None):
    row = ['']*61
    row[0], row[1], row[6], row[16] = identifier, '20200101', 'Actor A', 'Actor B'
    row[26], row[28], row[31], row[33] = '190', '19', '3', '2'
    row[52], row[56], row[57] = 'Lugar de prueba', '-34.6', '-58.4'
    row[59] = stamp or datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')
    row[60] = 'https://example.org/news'
    return row


def test_gdelt_separates_news_ingestion_and_event_date():
    row = event_row(stamp='20261120144500')
    valid, invalid = parse_gdelt('\t'.join(row)+'\ninvalid\n')
    assert invalid == 1 and len(valid) == 1
    assert valid[0]['properties']['event_date'] == '2020-01-01'
    assert valid[0]['properties']['observed_at'].startswith('2026-11-20')
    row[57] = '181'
    assert parse_gdelt('\t'.join(row))[0] == []


def test_gdelt_correlates_only_by_original_article_url():
    async def run():
        stream = io.StringIO()
        csv.writer(stream, delimiter='\t').writerows([event_row('1'), event_row('2')])
        compressed = io.BytesIO()
        with zipfile.ZipFile(compressed, 'w') as z:
            z.writestr('events.CSV', stream.getvalue())
        class Fake:
            async def text(self, *args, **kwargs):
                return '10 checksum http://data.gdeltproject.org/gdeltv2/20261120144500.export.CSV.zip'
            async def binary(self, url):
                assert url.startswith('https://data.gdeltproject.org/')
                return compressed.getvalue()
        result = await gdelt(Fake())
        assert len(result['data']['features']) == 2
        assert result['articles'] == [{'url': 'https://example.org/news', 'events': 2}]
        assert all(f['properties']['related_event_count'] == 2 for f in result['data']['features'])
    asyncio.run(run())


@pytest.mark.parametrize('data', [
    [{'time_tag':'2026-11-20T09:00:00','Kp':5.33}],
    [['time_tag','Kp'],['2026-11-20T09:00:00','5.33']],
])
def test_swpc_current_and_archived_formats(data):
    assert parse_kp(data)[0]['kp'] == 5.33
    with pytest.raises(ValueError):
        parse_kp([{'time_tag':'bad','Kp':999}])


def test_swpc_secondary_failure_preserves_observed_kp():
    async def run():
        class Fake:
            async def json(self, url):
                if 'k-index' in url:
                    return [{'time_tag':'2026-11-20T09:00:00','Kp':2.33}]
                if 'alerts' in url:
                    return []
                raise ValueError('scales offline')
        result = await spaceweather(Fake())
        assert result['summary']['kp'] == 2.33 and result['partial']
        assert result['items'] == [] and 'data' not in result
    asyncio.run(run())


def test_ioda_latest_recovery_and_excluded_sources():
    def signal(t, level='critical', source='bgp', code='AR'):
        return {'time':t,'level':level,'datasource':source,'value':40,'historyValue':100,
            'entity':{'code':code,'name':'Argentina','type':'country'}}
    centers = {'AR':{'latitude':'-34.6','longitude':'-58.4'}}
    result, _ = parse_ioda({'data':[signal(2),signal(3,'normal'),signal(4, source='gtr')]}, centers)
    assert result['features'] == []
    result, missing = parse_ioda({'data':[signal(2), signal(1,'normal'),signal(3,source='ping-slash24')]}, centers)
    props = result['features'][0]['properties']
    assert props['approximate'] and props['signal_count'] == 2
    assert props['signals'][0]['drop_percent'] == 60
    assert missing == 0
    assert parse_ioda({'data':[signal(2,code='ZZ')]}, centers)[1] == 1
    with pytest.raises(ValueError):
        parse_ioda({'error':'upstream failure','data':[]}, centers)


def test_kev_validates_cve_and_has_no_fabricated_geography():
    async def run():
        class Fake:
            async def json(self, url):
                return {'catalogVersion':'test','vulnerabilities':[
                    {'cveID':'CVE-2026-12345','vendorProject':'Test','dateAdded':'2026-11-20','knownRansomwareCampaignUse':'Known'},
                    {'cveID':'not-a-CVE'}]}
        result = await kev(Fake())
        assert len(result['items']) == 1 and 'data' not in result
        assert result['items'][0]['ransomware'] == 'Known'
        assert 'latitude' not in result['items'][0]
    asyncio.run(run())


def test_wikidata_expands_published_relations_and_earth_coordinates():
    async def run():
        class Fake:
            async def json(self, url, **kwargs):
                args = parse_qs(urlparse(url).query)
                if args.get('action') == ['wbsearchentities']:
                    return {'search':[{'id':'Q1','label':'Test'}]}
                if args['ids'] == ['Q1']:
                    return {'entities':{'Q1':{'labels':{'es':{'value':'Entidad de prueba'}},'claims':{
                        'P17':[{'mainsnak':{'datavalue':{'value':{'id':'Q414'}}}}],
                        'P625':[{'mainsnak':{'datavalue':{'value':{'latitude':0,'longitude':0,'globe':'http://www.wikidata.org/entity/Q2','precision':.1}}}}]}}}}
                return {'entities':{'Q414':{'labels':{'es':{'value':'Argentina'}}}}}
        result = await entity(Fake(), 'Q1')
        assert result['relations'][0]['name'] == 'Argentina'
        assert result['data']['features'][0]['geometry']['coordinates'] == [0,0]
        assert (await search(Fake(), 'Test'))['items'][0]['id'] == 'Q1'
    asyncio.run(run())


def test_wikidata_missing_coordinates_remain_non_spatial():
    async def run():
        class Fake:
            async def json(self, *args, **kwargs):
                return {'entities':{'Q1':{'claims':{},'labels':{}}}}
        result = await entity(Fake(), 'Q1')
        assert result['data']['features'] == []
    asyncio.run(run())


def test_aircraft_auth_is_private_and_quota_shared_across_areas_and_restart():
    async def run():
        class Fake:
            def __init__(self):
                self.calls = 0
            async def json(self, url, headers=None, attempts=None):
                self.calls += 1
                assert headers['x-api-key'] == 'private-test-key-never-returned'
                assert attempts == 1
                return {'now':time.time(),'ac':[{'hex':'abcdef','lat':0,'lon':0,'dbFlags':1}]}
        http = Fake()
        tracker = AirTraffic(http)
        a, b = await asyncio.gather(tracker.get(0,0), tracker.get(0,0))
        assert http.calls == 1 and a['quota']['authenticated']
        assert 'private-test-key' not in json.dumps(a)
        assert a['data']['features'][0]['properties']['military'] is True
        new_zone = await tracker.get(10,10)
        assert new_zone['deferred'] and new_zone['area']['lat'] == 0
        restarted = await AirTraffic(http).get(10,10)
        assert restarted['deferred'] and http.calls == 1
    asyncio.run(run())


def test_aircraft_respects_retry_after_and_daily_budget(monkeypatch):
    async def run():
        class Fake:
            def __init__(self): self.calls = 0
            async def json(self, url, **kwargs):
                self.calls += 1
                response = httpx.Response(429, headers={'Retry-After':'3600'}, request=httpx.Request('GET',url))
                raise httpx.HTTPStatusError('limited',request=response.request,response=response)
        http=Fake();tracker=AirTraffic(http)
        result=await tracker.get()
        assert result['layer']['state'] == 'unavailable'
        assert read_cache('adsb-usage')['blocked_until'] > time.time()+3500
        await tracker.get(20,20)
        assert http.calls == 1
        usage=read_cache('adsb-usage');usage.update(used=450,last_attempt=0,blocked_until=0);write_cache('adsb-usage',usage)
        await tracker.get(30,30)
        assert http.calls == 1
    asyncio.run(run())


def test_aircraft_handles_unknown_classification_and_millisecond_time():
    data=normalize_aircraft({'now':1700000000000,'ac':[{'hex':'x','lat':0,'lon':0,'category':'A7','seen_pos':3},{'hex':'missing'}]})
    assert len(data['features']) == 1
    p=data['features'][0]['properties']
    assert p['military'] is None and p['observed_at'].startswith('2023-11-14')
    assert normalize_aircraft({'ac':[{'hex':'x','lat':0,'lon':0}]})['features'][0]['properties']['observed_at'] is None


def test_adsb_fi_is_keyless_and_isolated_from_optional_authenticated_provider():
    async def run():
        class Fake:
            def __init__(self): self.calls = []
            async def json(self, url, headers=None, attempts=None):
                self.calls.append(url)
                assert attempts == 1
                if 'opendata.adsb.fi' in url:
                    assert headers == {}  # even with ADSB_LOL_API_KEY configured
                    assert '/api/v3/lat/0/lon/0/dist/100' in url
                else:
                    assert headers['x-api-key'] == 'private-test-key-never-returned'
                return {'now':time.time()*1000, 'ac':[{'hex':'abcdef','lat':0,'lon':0,'flight':'TEST'}]}
        http=Fake();fi=AirTraffic(http,'adsb_fi');lol=AirTraffic(http,'adsb_lol')
        results=await asyncio.gather(fi.get(0,0,100),fi.get(0,0,100),lol.get(0,0,100))
        assert len(http.calls) == 2
        result=results[0]
        assert result['provider'] == 'adsb_fi' and not result['quota']['authenticated']
        assert 'private-test-key' not in json.dumps(result)
        assert result['layer']['state'] == 'ready' and result['layer']['interval'] == 60
        assert result['data']['features'][0]['properties']['source_url'] == 'https://globe.adsb.fi/?icao=abcdef'
        assert 'no comercial' in result['note']
        assert read_cache('adsb-fi-usage')['used'] == read_cache('adsb-usage')['used'] == 1
        other=await AirTraffic(http,'adsb_fi').get(10,10)
        assert other['deferred'] and other['area']['lat'] == 0 and len(http.calls) == 2
    asyncio.run(run())


def test_adsb_fi_retains_valid_empty_result_and_respects_rate_limit():
    async def run():
        class Fake:
            def __init__(self): self.calls=0
            async def json(self,url,**kwargs):
                self.calls+=1
                if self.calls == 1: return {'now':time.time(),'ac':[]}
                response=httpx.Response(429,headers={'Retry-After':'600'},request=httpx.Request('GET',url))
                raise httpx.HTTPStatusError('limited',request=response.request,response=response)
        http=Fake();tracker=AirTraffic(http,'adsb_fi')
        result=await tracker.get()
        assert result['layer']['state'] == 'empty' and result['data']['features'] == []
        usage=read_cache('adsb-fi-usage');usage['last_attempt']=0;write_cache('adsb-fi-usage',usage)
        result=await tracker.get()
        assert result['layer']['state'] == 'stale' and result['data']['features'] == []
        assert read_cache('adsb-fi-usage')['blocked_until'] > time.time()+590
        await tracker.get(10,10)
        assert http.calls == 2
    asyncio.run(run())
