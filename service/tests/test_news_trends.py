import asyncio
import time
from datetime import datetime,timezone
from types import SimpleNamespace
from xml.sax.saxutils import escape

import pytest
from fastapi.testclient import TestClient

from backend import news_trends as trends
from backend.core import iso,read_cache,write_cache


@pytest.fixture(autouse=True)
def four_feed_catalog_fixture(monkeypatch):
    """These fixture scenarios exercise the four original feeds without network."""
    monkeypatch.setattr(trends, 'SOURCES', trends.SOURCES[:4])


def rss(title='Elecciones presidenciales en España',link='https://www.bbc.com/mundo/articles/news',date=None):
    date=date or iso()
    return f'<rss><channel><item><title>{escape(title)}</title><link>{escape(link)}</link><pubDate>{date}</pubDate><description>El gobierno anunció elecciones.</description></item></channel></rss>'


def item(identifier,title,publisher,age=0):
    return {'id':identifier,'title':title,'name':title,'publisher':publisher,'source_url':'https://example.org/'+identifier,'topics':['politics'],'published_at':iso(time.time()-age)}


def test_rss_and_rdf_dates_titles_topics_and_tracking_deduplication():
    now=time.time();source=trends.SOURCES[0]
    parsed=trends.parse_feed(rss(link='https://www.bbc.com/mundo/articles/news?at_medium=RSS&utm_source=feed'),source,now)
    assert parsed[0]['source_url']=='https://www.bbc.com/mundo/articles/news'
    assert parsed[0]['publisher']=='BBC Mundo' and parsed[0]['topics']==['politics']
    assert parsed[0]['id'].startswith('rss-') and parsed[0]['news_catalog']=='rss'
    rdf='<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"><item><title>Elecciones presidenciales</title><link>https://www.dw.com/es/news/a-123</link><dc:date>'+iso()+'</dc:date></item></rdf:RDF>'
    assert len(trends.parse_feed(rdf,trends.SOURCES[1],now))==1


@pytest.mark.parametrize('link,date',[
    ('http://127.0.0.1/private',None),('https://www.bbc.com.evil.test/news',None),
    ('https://www.bbc.com/news','not-a-date'),('https://www.bbc.com/news',iso(time.time()+3600)),
    ('https://www.bbc.com/news',iso(time.time()-31*86400)),
])
def test_feed_rejects_foreign_hosts_invalid_dates_and_future_news(link,date):
    with pytest.raises(ValueError):trends.parse_feed(rss(link=link,date=date),trends.SOURCES[0],time.time())


def test_feed_retains_news_published_within_the_last_month():
    now=time.time()
    parsed=trends.parse_feed(rss(date=iso(now-20*86400)),trends.SOURCES[0],now)
    assert len(parsed)==1 and parsed[0]['published_at']==iso(now-20*86400)


def test_ranking_prioritizes_independent_publishers_not_duplicate_records():
    first=item('one','Pedro Sánchez renuncia al liderazgo del PSOE tras las elecciones','BBC Mundo')
    second=item('two','Pedro Sánchez renuncia al liderazgo del PSOE después de las elecciones','DW Español',300)
    other=[item('x'+str(i),'Rusia anuncia nuevas maniobras militares en Siberia','France 24 Español',i*20) for i in range(5)]
    groups=trends.rank([first,first,second,*other],time.time())
    assert len(groups)==2 and groups[0]['publisher_count']==2 and groups[0]['article_count']==2
    assert groups[1]['article_count']==5 and groups[0]['rank']==1


def test_unrelated_headlines_stay_separate_and_activity_uses_publication_time():
    rows=[item('a','Argentina anuncia reforma electoral del gobierno','BBC Mundo',3600),
          item('b','Argentina anuncia reforma electoral del gobierno','DW Español',7*3600),
          item('c','Japón sufre un terremoto en la costa del Pacífico','France 24 Español',100),
          item('d','Noticia antigua que no pertenece a este período','BBC Mundo',25*3600)]
    groups=trends.rank(rows,time.time())
    assert len(groups)==2 and groups[0]['last_6h']==1 and groups[0]['previous_6h']==1
    assert sum(group['article_count'] for group in groups)==3


@pytest.mark.parametrize('hours,expected',[
    (168,{'today','week'}),
    (720,{'today','week','month'}),
])
def test_week_and_month_windows_use_publication_dates(hours,expected):
    rows=[item(identifier,'El gobierno anuncia una reforma electoral','BBC Mundo',age*86400)
          for identifier,age in [('today',0),('week',6),('month',20),('expired',31)]]
    groups=trends.rank(rows,time.time(),hours)
    assert {row['id'] for group in groups for row in group['articles']}==expected


def test_catalog_caches_requests_and_retains_explicitly_stale_sources():
    async def run():
        now=time.time()
        class HTTP:
            def __init__(self):self.locks={};self.calls=0
            async def text(self,url,**kwargs):
                self.calls+=1
                if url==trends.SOURCES[0]['url']:return rss()
                raise ValueError('Unavailable')
        old=item('old','Una noticia anterior','DW Español');old['feed_id']='dw'
        write_cache('news-rss-feed-dw',{'at':now-1000,'articles':[old]})
        http=HTTP();data=await trends.catalog(http)
        assert len(data['articles'])==2
        assert [source['state'] for source in data['sources']]==['ready','stale','unavailable','unavailable']
        assert await trends.catalog(http)==data and http.calls==4
    asyncio.run(run())


def test_catalog_retains_month_history_and_removes_expired_registered_articles():
    async def run():
        class HTTP:
            def __init__(self):self.locks={}
            async def text(self,url,**kwargs):return rss()
        retained=item('retained','Una noticia de hace veinte días','BBC Mundo',20*86400)
        expired=item('expired','Una noticia de hace treinta y un días','BBC Mundo',31*86400)
        write_cache('news-rss-items',{'retained':retained,'expired':expired})
        data=await trends.catalog(HTTP())
        assert 'retained' in {row['id'] for row in data['articles']}
        assert 'expired' not in {row['id'] for row in data['articles']}
        assert trends.find('retained')==retained and trends.find('expired') is None
    asyncio.run(run())


@pytest.mark.parametrize('history_age,partial',[(2,True),(31,False)])
def test_month_analysis_identifies_incomplete_collection_history(monkeypatch,history_age,partial):
    now=time.time();started=iso(now-history_age*86400)
    async def catalog(_):
        return {'at':now,'sources':[],'articles':[],'history_started_at':started}
    monkeypatch.setattr(trends,'catalog',catalog)
    monkeypatch.setattr(trends.time,'time',lambda:now)
    data=asyncio.run(trends.analyze(None,720))
    assert data['window_hours']==720 and data['history_started_at']==started
    assert data['history_partial'] is partial


@pytest.mark.parametrize('language', ['es', 'en'])
def test_reader_uses_public_rss_summary_when_article_is_not_extractable(monkeypatch, language):
    from backend import news
    async def unavailable(*args):return {'available':False}
    monkeypatch.setattr(news,'article',unavailable)
    row={**item('rss-id','Noticia publicada','BBC Mundo'),'summary':'Resumen público del medio.', 'language':language}
    result=asyncio.run(trends.article(None,row))
    assert result['reader_mode']=='summary' and result['paragraphs']==[row['summary']]
    assert 'Resumen publicado' in result['note'] and result['language']==language


def test_news_endpoints_accept_only_registered_items_and_spanish_target(monkeypatch):
    from backend import app as module
    row={**item('rss-test','Noticia registrada','BBC Mundo',20*86400),'summary':'Resumen público.'}
    write_cache('news-rss-items',{'rss-test':row})
    async def article(*args):return {'available':True,'title':row['title'],'paragraphs':[row['summary']],'language':'es'}
    async def analyze(*args):return {'groups':[]}
    monkeypatch.setattr(trends,'article',article);monkeypatch.setattr(trends,'analyze',analyze)
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        assert client.get('/api/news/trends?hours=24').status_code==200
        assert client.get('/api/news/trends?hours=168').status_code==200
        assert client.get('/api/news/trends?hours=720').status_code==200
        assert client.get('/api/news/trends?hours=721').status_code==422
        assert client.get('/api/news/trends?hours=0').status_code==422
        assert client.get('/api/news/articles/unknown/article').status_code==404
        assert client.post('/api/news/articles/unknown/translate').status_code==404
        assert client.get('/api/news/articles/rss-test/article').json()['title']==row['title']
        assert client.post('/api/news/articles/rss-test/translate?target=en').status_code==422
        result=client.post('/api/news/articles/rss-test/translate?source=es')
        assert result.status_code==200 and result.json()['language']=='es'
