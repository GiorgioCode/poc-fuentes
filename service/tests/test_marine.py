import asyncio
import time
from datetime import datetime, timezone

import pytest

from backend.marine import normalize_vessels, vessels


def point(mmsi=123456789, **properties):
    return {'type':'Feature','geometry':{'type':'Point','coordinates':[25,60]},'properties':{'mmsi':mmsi,'sog':12,'cog':90,'heading':95,'timestamp':24,'timestampExternal':time.time()*1000,**properties}}


def test_ais_joins_metadata_and_uses_record_time_not_second_of_minute():
    result=normalize_vessels({'features':[point()]},[{'mmsi':123456789,'name':'TEST SHIP','destination':'HELSINKI','shipType':70}])
    p=result['features'][0]['properties']
    assert p['name']=='TEST SHIP' and p['mmsi']=='123456789'
    assert p['observed_at'].startswith(str(datetime.now(timezone.utc).year)) and p['metadata_at'] is None
    assert p['course_deg']==90 and p['heading']==95 and p['speed_knots']==12


def test_ais_sentinels_and_missing_dates_do_not_become_usable_motion():
    p=normalize_vessels({'features':[point(sog=102.3,cog=360,heading=511,timestampExternal=None)]},[])['features'][0]['properties']
    assert all(p[k] is None for k in ['speed_knots','course_deg','heading','observed_at'])
    assert normalize_vessels({'features':[point(mmsi=1)]},[])['features']==[]
    invalid=point();invalid['geometry']['coordinates']=[200,0]
    assert normalize_vessels({'features':[invalid]},[])['features']==[]
    with pytest.raises(ValueError):normalize_vessels({'error':'offline'},[])


def test_metadata_failure_preserves_positions_with_partial_state():
    async def run():
        class Fake:
            async def json(self,url,ttl,headers,attempts):
                assert headers['Digitraffic-User'] and headers['Accept-Encoding']=='gzip' and attempts==1
                assert 'key' not in str(headers).lower()
                if url.endswith('locations'):return {'features':[point()]}
                raise ValueError('metadata unavailable')
        result=await vessels(Fake())
        assert result['partial'] and len(result['data']['features'])==1
        assert 'no cobertura mundial' in result['note'] and 'CC BY 4.0' in result['note']
    asyncio.run(run())
