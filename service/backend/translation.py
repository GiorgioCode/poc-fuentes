"""Spanish article translation using installed models, with a bounded fallback."""
import asyncio
import hashlib
import html
import json
import time
import httpx
from datetime import datetime, timezone
from urllib.parse import urlencode

from .core import read_cache, write_cache
from . import local_translation

LANGUAGES = {'en','es','pt','fr','de','it','ru','uk','ar','zh','ja','ko','tr','fi','sv','nl','pl','he','hi'}
DAILY_LIMIT = 5000


class TranslationError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def segments(text, limit=480):
    result, buffer, size = [], '', 0
    for char in text:
        width = len(char.encode('utf-8'))
        if size+width > limit:
            cut = max(buffer.rfind(' '), buffer.rfind('\n'))
            if cut > len(buffer)//2:
                result.append(buffer[:cut].strip());buffer = buffer[cut:].lstrip()
            else:
                result.append(buffer);buffer = ''
            size = len(buffer.encode('utf-8'))
        buffer += char;size += width
    if buffer.strip():result.append(buffer.strip())
    return result


async def translate_article(http, article, source='auto', target='es', cancelled=None):
    if source not in LANGUAGES | {'auto'} or target != 'es':
        raise TranslationError('El destino admitido es español.', 422)
    if not article.get('available'):
        raise TranslationError('No hay texto de noticia disponible para traducir.', 409)
    if cancelled and await cancelled():
        raise TranslationError('Traducción cancelada.', 499)
    if source == 'auto':
        try:
            source = await asyncio.to_thread(local_translation.detect, article)
        except Exception as exc:
            raise TranslationError('No se pudo detectar el idioma. Se requiere el idioma de origen.') from exc
    if source not in LANGUAGES:
        raise TranslationError('El idioma detectado no está admitido.', 422)
    if source == target:
        return {**article, 'source_language':source, 'language':target, 'provider':'Original; mismo idioma'}
    model_version = local_translation.version(source)
    if model_version is not None:
        texts = [article['title'], *article['paragraphs']]
        key = 'translation-local-'+hashlib.sha256(json.dumps([model_version,source,texts],ensure_ascii=False).encode()).hexdigest()
        async with http.locks.setdefault('translation-local', asyncio.Lock()):
            cached = read_cache(key)
            if cached and time.time()-cached['at'] < 7*86400:
                return cached['result']
            translated = []
            for text in texts:
                if cancelled and await cancelled():
                    raise TranslationError('Traducción cancelada.', 499)
                try:
                    translated.append(await asyncio.to_thread(local_translation.translate_text, text, source))
                except Exception as exc:
                    raise TranslationError('No se pudo completar la traducción local. El original sigue disponible.') from exc
            result = {'available':True, 'title':translated[0], 'paragraphs':translated[1:], 'source_url':article.get('source_url'),
                'source_language':source, 'language':'es', 'provider':'Argos / CTranslate2 local',
                'note':'Traducción automática.'}
            write_cache(key, {'at':time.time(), 'result':result})
            return result
    return await translate_mymemory(http, article, source, cancelled)


async def translate_mymemory(http, article, source, cancelled=None):
    target = 'es'
    texts = [article['title'], *article['paragraphs']]
    key = 'translation-'+hashlib.sha256(json.dumps([source,target,texts],ensure_ascii=False).encode()).hexdigest()
    async with http.locks.setdefault('translation-budget', asyncio.Lock()):
        cached = read_cache(key)
        if cached and time.time()-cached['at'] < 7*86400:
            return cached['result']
        today = datetime.now(timezone.utc).date().isoformat()
        usage = read_cache('translation-usage') or {}
        if usage.get('day') != today:usage = {'day':today, 'used':0}
        required = sum(map(len, texts))
        if usage.get('blocked') or usage['used']+required > DAILY_LIMIT:
            raise TranslationError('La cuota gratuita no alcanza para esta noticia completa.', 429)
        translated = []
        for text in texts:
            pieces = []
            for segment in segments(text):
                if cancelled and await cancelled():
                    raise TranslationError('Traducción cancelada.', 499)
                usage['used'] += len(segment)
                write_cache('translation-usage', usage)  # failures also count
                try:
                    response = await http.json('https://api.mymemory.translated.net/get?'+urlencode({'q':segment,'langpair':source+'|'+target}), attempts=1)
                except httpx.HTTPStatusError as exc:
                    if exc.response.status_code == 429:
                        usage['blocked'] = True;write_cache('translation-usage', usage)
                        raise TranslationError('El servicio de traducción alcanzó su cuota gratuita.', 429)
                    raise TranslationError('El servicio de traducción no respondió. El original sigue disponible.')
                except Exception:
                    raise TranslationError('El servicio de traducción no respondió. El original sigue disponible.')
                if not isinstance(response, dict):
                    raise TranslationError('El proveedor devolvió una respuesta de traducción inválida.')
                if response.get('quotaFinished') or str(response.get('responseStatus')) == '429':
                    usage['blocked'] = True;write_cache('translation-usage', usage)
                    raise TranslationError('El proveedor agotó su cuota gratuita.', 429)
                data = response.get('responseData')
                value = data.get('translatedText') if isinstance(data,dict) else None
                if str(response.get('responseStatus')) != '200' or not isinstance(value, str) or not value.strip():
                    raise TranslationError('El proveedor no pudo traducir esta noticia. El original sigue disponible.')
                pieces.append(html.unescape(value))
            translated.append(' '.join(pieces))
        result = {'available':True, 'title':translated[0], 'paragraphs':translated[1:], 'source_url':article.get('source_url'),
            'source_language':source, 'language':target, 'provider':'MyMemory / Translated',
            'note':'Traducción automática.'}
        write_cache(key, {'at':time.time(), 'result':result})
        return result
