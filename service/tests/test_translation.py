import asyncio
import json
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from backend import translation
from backend.core import read_cache, write_cache, collection, feature
from backend.news import parse_article
from backend.service import ADAPTERS, LayerService


ARTICLE={'available':True,'title':'Public news','paragraphs':['A published paragraph about international relations.'],'language':'en','source_url':'https://example.org/news'}


def test_article_preserves_declared_language_without_guessing():
    html='<html lang="pt-BR"><h1>Título público</h1><article><p>'+('Texto público da notícia. '*20)+'</p></article></html>'
    assert parse_article(html)['language']=='pt'
    assert parse_article(html.replace('lang="pt-BR"',''))['language'] is None


def test_unicode_chunks_respect_provider_byte_limit():
    original='消息 '*500+'x'*1000
    chunks=translation.segments(original)
    assert all(len(chunk.encode())<=480 for chunk in chunks)
    assert ''.join(''.join(chunks).split())==''.join(original.split())


def test_translation_is_complete_cached_and_never_modifies_original():
    async def run():
        class Fake:
            def __init__(self):self.locks={};self.calls=0
            async def json(self,url,attempts):
                self.calls+=1;assert attempts==1
                parsed=urlparse(url);query=parse_qs(parsed.query)
                assert parsed.hostname=='api.mymemory.translated.net' and query['langpair']==['en|es']
                assert len(query['q'][0].encode())<=500 and 'key' not in query
                return {'responseStatus':200,'quotaFinished':False,'responseData':{'translatedText':'ES: '+query['q'][0]}}
        http=Fake();saved=json.dumps(ARTICLE)
        result=await translation.translate_mymemory(http,ARTICLE,'en')
        assert result['language']=='es' and len(result['paragraphs'])==1
        assert json.dumps(ARTICLE)==saved
        calls=http.calls
        assert await translation.translate_mymemory(http,ARTICLE,'en')==result and http.calls==calls
        assert read_cache('translation-usage')['used']>0
    asyncio.run(run())


def test_translation_checks_budget_before_sending_and_rejects_unsupported_languages(monkeypatch):
    async def run():
        http=SimpleNamespace(locks={})
        monkeypatch.setattr(translation,'DAILY_LIMIT',10)
        with pytest.raises(translation.TranslationError) as exc:await translation.translate_mymemory(http,ARTICLE,'en')
        assert exc.value.status==429
        with pytest.raises(translation.TranslationError) as exc:await translation.translate_article(http,ARTICLE,'unknown')
        assert exc.value.status==422
        result=await translation.translate_article(http,ARTICLE,'es')
        assert result['title']==ARTICLE['title']
    asyncio.run(run())


def test_provider_quota_message_is_never_rendered_as_translated_news():
    async def run():
        class Fake:
            locks={}
            async def json(self,*args,**kwargs):return {'responseStatus':200,'quotaFinished':True,'responseData':{'translatedText':'QUOTA WARNING'}}
        with pytest.raises(translation.TranslationError) as exc:await translation.translate_mymemory(Fake(),ARTICLE,'en')
        assert exc.value.status==429 and read_cache('translation-usage')['blocked']
    asyncio.run(run())


def test_disconnection_stops_between_segments():
    async def run():
        class Fake:
            def __init__(self):self.locks={};self.calls=0
            async def json(self,*args,**kwargs):self.calls+=1;return {'responseStatus':200,'responseData':{'translatedText':'Texto'}}
        http=Fake()
        async def cancelled():return http.calls>=1
        with pytest.raises(translation.TranslationError) as exc:await translation.translate_mymemory(http,ARTICLE,'en',cancelled=cancelled)
        assert exc.value.status==499 and http.calls==1
    asyncio.run(run())


def test_translation_endpoint_accepts_only_registered_articles(monkeypatch):
    from backend import app as module
    async def events(_):return {'data':collection([feature('registered',0,0,{'source_url':'https://example.org/news'})])}
    async def article(_,url):assert url==ARTICLE['source_url'];return ARTICLE
    async def translated(_,article,source,target,cancelled):assert article==ARTICLE and source in ('en','auto') and target=='es';return {'title':'Noticia pública','paragraphs':['Texto'],'language':'es'}
    monkeypatch.setitem(ADAPTERS,'gdelt',events);monkeypatch.setattr(module,'service',LayerService());monkeypatch.setattr(module.news,'article',article);monkeypatch.setattr(module.translation,'translate_article',translated)
    with TestClient(module.app, headers={'Authorization':'Bearer '+'a'*64}) as client:
        assert client.post('/api/gdelt/unknown/translate?source=en').status_code==404
        assert client.post('/api/gdelt/registered/translate?source=xx').status_code==422
        result=client.post('/api/gdelt/registered/translate?source=en')
        assert result.status_code==200 and result.json()['language']=='es'
        assert client.post('/api/gdelt/registered/translate').status_code==200
        assert client.post('/api/gdelt/registered/translate?source=en&target=fr').status_code==422


def test_missing_html_language_is_detected_from_article_text():
    from backend import local_translation
    article={**ARTICLE,'language':None,'paragraphs':['International leaders discussed security cooperation, natural resources and diplomatic relations between their countries.']}
    assert local_translation.detect(article)=='en'
    article['paragraphs']=['Los dirigentes internacionales debatieron sobre la cooperación militar, los recursos naturales y las relaciones diplomáticas entre sus países.']
    assert local_translation.detect(article)=='es'


def test_local_translation_works_for_long_articles_despite_exhausted_remote_quota(monkeypatch):
    async def run():
        from backend import local_translation
        article={**ARTICLE,'language':None,'paragraphs':['Published news paragraph. '*300,'Another paragraph.']}
        saved=json.dumps(article);calls=[]
        monkeypatch.setattr(local_translation,'detect',lambda article:'en')
        monkeypatch.setattr(local_translation,'version',lambda source:'test-model-1')
        def translate(text,source):
            calls.append((text,source));return 'Texto traducido: '+text
        monkeypatch.setattr(local_translation,'translate_text',translate)
        write_cache('translation-usage',{'day':translation.datetime.now(translation.timezone.utc).date().isoformat(),'used':5000,'blocked':True})
        http=SimpleNamespace(locks={})  # Deliberately no HTTP method available.
        result=await translation.translate_article(http,article)
        assert result['language']=='es' and result['source_language']=='en'
        assert len(result['paragraphs'])==2 and result['provider']=='Argos / CTranslate2 local'
        assert calls==[(text,'en') for text in [article['title'],*article['paragraphs']]]
        assert json.dumps(article)==saved
        assert await translation.translate_article(http,article)==result and len(calls)==3
    asyncio.run(run())


def test_spanish_detection_returns_original_without_translation(monkeypatch):
    async def run():
        monkeypatch.setattr(translation.local_translation,'detect',lambda article:'es')
        result=await translation.translate_article(SimpleNamespace(locks={}),ARTICLE)
        assert result['language']=='es' and result['title']==ARTICLE['title']
        assert result['source_language']=='es'
    asyncio.run(run())


def test_cancelling_local_translation_stops_before_next_paragraph(monkeypatch):
    async def run():
        calls=[]
        monkeypatch.setattr(translation.local_translation,'version',lambda source:'test-model-1')
        def translate(text,source):calls.append(text);return 'Texto traducido'
        monkeypatch.setattr(translation.local_translation,'translate_text',translate)
        async def cancelled():return bool(calls)
        with pytest.raises(translation.TranslationError) as exc:
            await translation.translate_article(SimpleNamespace(locks={}),ARTICLE,'en',cancelled=cancelled)
        assert exc.value.status==499 and calls==[ARTICLE['title']]
    asyncio.run(run())
