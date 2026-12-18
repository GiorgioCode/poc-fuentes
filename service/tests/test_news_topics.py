import asyncio

from backend.core import collection, feature, iso, write_cache
from backend.intelligence import parse_gdelt
from backend.news_topics import annotate_topics, classify
from backend.service import LayerService


def test_topics_use_specific_actor_fields_and_cameo_without_assuming_every_event_is_political():
    assert set(classify({'actor_types':['MIL','GOV'],'actor_countries':['USA','CHN']}))=={'military','politics','international'}
    assert 'military' in classify({'event_code':'190'})
    assert 'international' in classify({'event_code':'050'})
    assert 'military' not in classify({'event_code':'180','actors':'LOCAL POLICE'})
    assert 'politics' not in classify({'event_code':'010','actors':'COMPANY'})
    assert not classify({'actor_countries':['USA','CHN'],'actors':'SPORTS TEAM'})


def test_resource_keywords_decode_accents_and_exclude_host_tracking_and_substrings():
    assert 'resources' in classify({'source_url':'https://example.org/energ%C3%ADa/miner%C3%ADa-litio'})
    assert 'resources' in classify({'source_url':'https://example.org/water-supply-shortage'})
    assert 'resources' in classify({'source_url':'https://example.org/rare-earth-deposits'})
    for url in ['https://oil.example.org/article?theme=military','https://example.org/spoilers-of-new-film','https://example.org/water-polo-tournament']:
        assert not classify({'source_url':url})


def test_intelligence_topics_use_explicit_evidence_and_do_not_equate_ai_rebels_or_nuclear_energy_to_threats():
    assert 'intelligence' in classify({'actor_types':['SPY']})
    assert 'intelligence' in classify({'event_code':'064'})
    assert 'intelligence' in classify({'source_url':'https://example.org/intelligence-agency-report'})
    assert 'cyber' in classify({'source_url':'https://example.org/ransomware-attack'})
    assert 'infrastructure' in classify({'source_url':'https://example.org/undersea-cable-disruption'})
    assert 'organized_crime' in classify({'source_url':'https://example.org/money-laundering-investigation'})
    assert 'influence' in classify({'source_url':'https://example.org/disinformation-campaign'})
    assert 'sanctions' in classify({'event_code':'163'})
    assert 'intelligence' not in classify({'source_url':'https://example.org/artificial-intelligence-business'})
    assert 'terrorism' not in classify({'actor_types':['REB']})
    assert 'sanctions' not in classify({'source_url':'https://example.org/nuclear-energy-plant'})


def test_article_topics_are_shared_only_for_the_exact_article_and_counts_are_distinct():
    rows=[feature('a',0,0,{'source_url':'https://example.org/item','actor_types':['MIL']}),
        feature('b',1,1,{'source_url':'https://example.org/item','actor_types':['GOV']}),
        feature('c',2,2,{'source_url':'https://example.org/other'})]
    payload=annotate_topics({'data':collection(rows)})
    assert payload['data']['features'][0]['properties']['topics']==['military','politics']
    assert payload['data']['features'][1]['properties']['topics']==['military','politics']
    assert payload['data']['features'][2]['properties']['topics']==[]
    assert payload['topic_summary']['articles']==2 and payload['topic_summary']['matched_articles']==1
    assert payload['topic_summary']['counts']=={'military':1,'politics':1}
    assert annotate_topics(payload) is payload


def test_parser_preserves_cameo_actor_roles_and_country_affiliations():
    row=['']*61;row[0]='1';row[1]='20261130';row[12]='MIL';row[23]='GOV';row[7]='USA';row[17]='CHN'
    row[26]='010';row[28]='01';row[56]='0';row[57]='0';row[59]='20261130140000';row[60]='https://example.org/item'
    parsed,skipped=parse_gdelt('\t'.join(row))
    assert not skipped
    assert parsed[0]['properties']['actor_types']==['GOV','MIL']
    assert parsed[0]['properties']['actor_countries']==['CHN','USA']


def test_old_cached_events_are_classified_without_refetching_gdelt():
    async def run():
        class NoNetwork:
            async def text(self,*args,**kwargs):raise AssertionError('No additional provider query')
        import time
        write_cache('layer-gdelt',{'attempt_ts':time.time(),'success_ts':time.time(),'fetched_at':iso(),
            'payload':{'data':collection([feature('old',0,0,{'source_url':'https://example.org/oil-discovery','event_code':'010'})])}})
        result=await LayerService(NoNetwork()).get('gdelt')
        assert result['data']['features'][0]['properties']['topics']==['resources']
        assert result['topic_summary']['counts']['resources']==1
    asyncio.run(run())
