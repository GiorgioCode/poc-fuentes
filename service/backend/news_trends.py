"""Explainable coverage ranking from independent public Spanish RSS feeds."""
import asyncio
import hashlib
import math
import re
import time
from collections import Counter
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse, urlunparse, parse_qsl, urlencode

from bs4 import BeautifulSoup
from defusedxml import ElementTree

from .core import iso, public_url, read_cache, write_cache
from .news_topics import classify, words
from .news_sources import SOURCES

RETENTION_DAYS = 30
MAX_ARTICLES = 5000
SOURCE_SIGNATURE = hashlib.sha256(repr(SOURCES).encode()).hexdigest()
STOP = words('a al algo algunos ante antes asi aun aunque bajo bien cada casi como con contra cual cuando de del desde donde dos durante e el ella ellas ellos en entre era es esa esas ese esos esta estaba estan estar estas este esto estos fue fueron ha habia han hasta hay hoy la las le les lo los mas me mi muy ni no nos nosotros o otra otras otro otros para pero por porque que quien se sea ser si sin sobre son su sus tambien te tiene todo todos tras tu un una unas uno unos ya yo dice dijo nuevo nueva nuevos nuevas noticia noticias ultima ultimas ultimo ultimos informe analisis vivo mundo internacional internacionales pais paises explica sobre ahora este esta estas estos podria puede pueden hace hacer sera seran años ano horas dia dias semana')


def clean(text, limit=800):
    return BeautifulSoup(text or '', 'html.parser').get_text(' ', strip=True)[:limit]


def canonical(url):
    value = public_url(url)
    if not value:
        return None
    parsed = urlparse(value)
    query = [(k,v) for k,v in parse_qsl(parsed.query) if not k.startswith(('utm_','at_')) and k not in ('maca','oc')]
    return urlunparse(parsed._replace(query=urlencode(query),fragment=''))


def parse_feed(xml, source, now):
    root = ElementTree.fromstring(xml)
    rows = []
    for item in root.iter():
        if item.tag.rsplit('}',1)[-1] not in ('item','entry'):
            continue
        fields = {child.tag.rsplit('}',1)[-1]:''.join(child.itertext()) or child.attrib.get('href','') for child in item}
        links=[child for child in item if child.tag.rsplit('}',1)[-1]=='link']
        alternate=next((child for child in links if child.attrib.get('rel','alternate')=='alternate'),None)
        if alternate is not None:fields['link']=alternate.text or alternate.attrib.get('href','')
        url = canonical(fields.get('link',''))
        if not url or not any(urlparse(url).hostname == host or urlparse(url).hostname.endswith('.'+host) for host in source['hosts']):
            continue
        title = clean(fields.get('title'),500)
        raw_date = fields.get('pubDate') or fields.get('date') or fields.get('published') or fields.get('updated')
        try:
            try: published = parsedate_to_datetime(raw_date)
            except (ValueError,TypeError): published = datetime.fromisoformat(raw_date.replace('Z','+00:00'))
            if published.tzinfo is None: published = published.replace(tzinfo=timezone.utc)
            stamp = published.timestamp()
        except (ValueError,TypeError,AttributeError,OverflowError):
            continue
        if not title or stamp > now+300 or stamp < now-RETENTION_DAYS*86400:
            continue
        summary = clean(fields.get('description') or fields.get('summary') or fields.get('encoded') or fields.get('content'),1000)
        topics = list(classify({'actors':title+' '+summary,'source_url':url}))
        rows.append({'id':'rss-'+hashlib.sha256(url.encode()).hexdigest()[:24], 'news_catalog':'rss',
            'name':title,'title':title,'summary':summary,'source_url':url,'publisher':source['name'],
            'publisher_group':source.get('publisher_group',source['id']),
            'feed_id':source['id'],'feed_focus':source.get('focus','general'),
            'published_at':iso(published),'topics':topics,'language':source.get('language','es')})
    if not rows:
        raise ValueError('El feed no contiene noticias recientes con fecha y enlace válidos.')
    return list({row['id']:row for row in rows}.values())


def terms(title):
    return {word[:-2] if word.endswith('es') and len(word)>7 else word[:-1] if word.endswith('s') and len(word)>5 else word
            for word in words(title)-STOP if len(word)>2 and not word.isdigit()}


def rank(items, now, hours=24):
    unique = {row['source_url']:row for row in items}
    rows = [row for row in unique.values() if 0 <= now-datetime.fromisoformat(row['published_at']).timestamp() <= hours*3600]
    rows.sort(key=lambda row:(row['published_at'],row['id']),reverse=True)
    documents = [terms(row['title']) for row in rows]
    frequencies = Counter(token for document in documents for token in document)
    weights = {token:1+math.log((len(rows)+1)/(count+1)) for token,count in frequencies.items()}
    def similar(first,second):
        common = first & second
        if len(common)<(2 if min(len(first),len(second))<=6 else 3):
            return 0
        return sum(weights[t]**2 for t in common)/math.sqrt(sum(weights[t]**2 for t in first)*sum(weights[t]**2 for t in second))
    clusters, token_clusters = [], {}
    for row,document in zip(rows,documents):
        candidates = Counter(index for token in document for index in token_clusters.get(token,()))
        scores = [(max(similar(document,other) for other in clusters[index]['terms'][:5]),index)
                  for index,count in candidates.items() if count>=2]
        score,index = max(scores,default=(0,-1))
        if score >= .32:
            clusters[index]['articles'].append(row);clusters[index]['terms'].append(document)
        else:
            index=len(clusters)
            clusters.append({'articles':[row],'terms':[document]})
        if len(clusters[index]['terms'])<=5:
            for token in document:token_clusters.setdefault(token,set()).add(index)
    groups=[]
    for cluster in clusters:
        articles=cluster['articles'];publishers=sorted({row['publisher'] for row in articles})
        publisher_groups=sorted({row.get('publisher_group') or row['publisher'] for row in articles})
        stamps=[datetime.fromisoformat(row['published_at']).timestamp() for row in articles]
        groups.append({'id':hashlib.sha256('|'.join(sorted(row['id'] for row in articles)).encode()).hexdigest()[:20],
            'title':articles[0]['title'],'articles':articles,'article_count':len(articles),'publishers':publishers,
            'publisher_count':len(publisher_groups),'publisher_groups':publisher_groups,'latest_at':max(row['published_at'] for row in articles),
            'last_6h':sum(now-stamp<21600 for stamp in stamps),
            'previous_6h':sum(21600<=now-stamp<43200 for stamp in stamps),
            'topics':sorted({topic for row in articles for topic in row['topics']})})
    groups.sort(key=lambda group:(group['publisher_count'],group['article_count'],group['latest_at'],group['id']),reverse=True)
    for position,group in enumerate(groups,1):group['rank']=position
    return groups


async def catalog(http):
    async with http.locks.setdefault('news-rss-catalog',asyncio.Lock()):
        old=read_cache('news-rss-catalog')
        history=read_cache('news-rss-history')
        if not history:
            history={'started_at':iso(old['at'] if old else time.time())}
            write_cache('news-rss-history',history)
        if old and old.get('retention_days')==RETENTION_DAYS and old.get('source_signature')==SOURCE_SIGNATURE and time.time()-old['at']<900:
            return {**old,'history_started_at':history['started_at']}
        now=time.time()
        async def load(source):
            previous=read_cache('news-rss-feed-'+source['id'])
            try:
                rows=parse_feed(await http.text(source['url'],ttl=900,limit=1_500_000,attempts=1),source,now)
                write_cache('news-rss-feed-'+source['id'],{'at':now,'articles':rows})
                return rows,{'name':source['name'],'url':source['url'],'state':'ready','fetched_at':iso(now),'articles':len(rows),'language':source.get('language','es'),'focus':source.get('focus','general')}
            except Exception:
                rows=previous['articles'] if previous and now-previous['at']<RETENTION_DAYS*86400 else []
                return rows,{'name':source['name'],'url':source['url'],'state':'stale' if rows else 'unavailable',
                             'fetched_at':iso(previous['at']) if previous else None,'articles':len(rows)}
        results=await asyncio.gather(*(load(source) for source in SOURCES))
        registry=read_cache('news-rss-items') or {}
        registry={key:row for key,row in registry.items() if now-datetime.fromisoformat(row['published_at']).timestamp()<RETENTION_DAYS*86400}
        for rows,_ in results:
            for row in rows:registry[row['id']]=row
        registry=dict(sorted(registry.items(),key=lambda pair:pair[1]['published_at'],reverse=True)[:MAX_ARTICLES])
        write_cache('news-rss-items',registry)
        result={'at':now,'retention_days':RETENTION_DAYS,'source_signature':SOURCE_SIGNATURE,'history_started_at':history['started_at'],'sources':[state for _,state in results],'articles':list(registry.values())}
        write_cache('news-rss-catalog',result)
        return result


async def analyze(http,hours=24):
    data=await catalog(http);now=time.time();groups=await asyncio.to_thread(rank,data['articles'],now,hours)
    started=data.get('history_started_at',iso(data['at']))
    return {'updated_at':iso(data['at']),'window_hours':hours,'sources':data['sources'],'groups':groups,
        'history_started_at':started,
        'history_partial':datetime.fromisoformat(started).timestamp()>now-hours*3600 or len(data['articles'])>=MAX_ARTICLES,
        'article_count':sum(group['article_count'] for group in groups),
        'method':'Prioriza grupos editoriales distintos; después, cantidad de noticias y fecha más reciente. Agrupación automática por similitud de titulares.',
        'coverage':'Muestra de medios internacionales y especializados; no mide audiencias ni representa toda la prensa mundial. Las noticias relacionadas pueden tratar aspectos distintos de un mismo tema.'}


def find(identifier):
    row=(read_cache('news-rss-items') or {}).get(identifier)
    if row and time.time()-datetime.fromisoformat(row['published_at']).timestamp()<RETENTION_DAYS*86400:
        return row
    return None


async def article(http,item):
    from . import news
    result=await news.article(http,item['source_url'])
    if not result.get('available') and item.get('summary'):
        return {'available':True,'title':item['title'],'paragraphs':[item['summary']], 'language':item.get('language') or None,
                'source_url':item['source_url'],'reader_mode':'summary',
                'note':'Resumen publicado por el medio. El artículo completo está disponible en el sitio original.'}
    return result
