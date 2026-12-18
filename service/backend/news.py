"""Plain text reader for public articles referenced by registered GDELT events."""
import asyncio
import hashlib
import ipaddress
import socket
import time
import re
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from .core import public_url, read_cache, write_cache


def parse_article(html):
    soup = BeautifulSoup(html, 'html.parser')
    language = (soup.html.get('lang', '') if soup.html else '').strip().lower().split('-')[0].split('_')[0]
    if not re.fullmatch(r'[a-z]{2,3}', language):
        language = None
    heading = soup.find('h1')
    meta = soup.find('meta', property='og:title')
    title = heading.get_text(' ', strip=True) if heading else meta.get('content', '') if meta else soup.title.get_text(' ', strip=True) if soup.title else ''
    for node in soup.select('script,style,noscript,nav,footer,header,aside,form,button,iframe,[hidden],[aria-hidden="true"]'):
        node.decompose()
    # Remove page furniture while retaining article headers and body paragraphs.
    for node in list(soup.find_all(['div', 'section'])):
        if node.attrs and any(word in ' '.join(node.get('class', [])).lower().split() for word in ('footer', 'cookie-banner', 'newsletter', 'related-articles', 'social-share')):
            node.decompose()
    candidates = soup.select('article,main,[itemprop="articleBody"],div,section')
    best, score = [], 0
    for node in candidates:
        paragraphs = [p.get_text(' ', strip=True) for p in node.find_all(['p', 'h2', 'h3', 'blockquote']) if not p.find_parent(['blockquote'])]
        paragraphs = list(dict.fromkeys(p for p in paragraphs if len(p) >= 25))
        size = sum(map(len, paragraphs))
        links = sum(len(a.get_text(' ', strip=True)) for a in node.find_all('a'))
        if size < 200 or links > size * .6:
            continue
        semantic = node.name == 'article' or node.get('itemprop') == 'articleBody' or any(word in ' '.join(node.get('class', [])) for word in ('article-body', 'story-body', 'entry-content', 'blog-content'))
        value = size - links * 2 + (500 if semantic else 0)
        if value >= score:
            best, score = paragraphs, value
    if not title or not best:
        raise ValueError('El medio no publica un cuerpo de noticia legible en su HTML público.')
    return {'title': title[:600], 'paragraphs': best[:250], 'language': language}


async def public_html(http, url):
    """Resolve and pin a public IP on every hop; never forward cookies or keys."""
    for _ in range(4):
        parsed = urlparse(url)
        port = 443 if parsed.scheme == 'https' else 80
        if not public_url(url) or parsed.port not in (None, port):
            raise ValueError('Destino de noticia no autorizado')
        addresses = await asyncio.get_running_loop().getaddrinfo(parsed.hostname, port, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
            raise ValueError('Destino de red no público')
        addresses.sort(key=lambda a: a[0] != socket.AF_INET)
        target = httpx.URL(url).copy_with(host=addresses[0][4][0], fragment=None)
        request = httpx.Request('GET', target, headers={
            'Host': httpx.URL(url).netloc.decode(), 'Accept': 'text/html,application/xhtml+xml',
            'User-Agent': 'CapasExternasPoC/0.1 (local news reader)'},
            extensions={'sni_hostname': httpx.URL(url).raw_host.decode()})
        async with http.semaphore:
            response = await http.client.send(request, stream=True)
            try:
                if response.status_code in (301, 302, 303, 307, 308):
                    destination = urljoin(url, response.headers.get('location', ''))
                    if parsed.scheme == 'https' and urlparse(destination).scheme != 'https':
                        raise ValueError('Redirección de noticia no autorizada')
                    url = destination
                    continue
                response.raise_for_status()
                if response.headers.get('content-type', '').split(';')[0].strip() not in ('text/html', 'application/xhtml+xml'):
                    raise ValueError('El medio no devolvió una página HTML')
                chunks, size = [], 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > 4_000_000:
                        raise ValueError('Noticia demasiado grande')
                    chunks.append(chunk)
                return b''.join(chunks)
            finally:
                await response.aclose()
    raise ValueError('Demasiadas redirecciones de noticia')


async def article(http, url):
    key = 'news-reader-' + hashlib.sha256(url.encode()).hexdigest()
    async with http.locks.setdefault(key, asyncio.Lock()):
        old = read_cache(key)
        if old and time.time() - old['attempt'] < 900:
            return old['result']
        try:
            async with asyncio.timeout(25):
                result = {'available': True, **parse_article(await public_html(http, url)), 'source_url': url}
        except Exception:
            result = {'available': False, 'source_url': url,
                'note': 'No se pudo obtener el texto público de esta noticia.'}
        write_cache(key, {'attempt': time.time(), 'result': result})
        return result
