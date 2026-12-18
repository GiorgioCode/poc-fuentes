"""Read compact map pages and a single bucket of camera details on demand."""
import hashlib
import json
import re
from functools import lru_cache
from zipfile import ZipFile

from .core import ROOT
from .cameras import media_key

INDEX = ROOT / 'data' / 'cameras.zip'


def media_id(url):
    return hashlib.sha256(media_key(url).encode()).digest()[:12]


def read(name):
    with ZipFile(INDEX) as archive:
        return archive.read(name)


@lru_cache(maxsize=1)
def manifest():
    return json.loads(read('manifest.json'))


@lru_cache(maxsize=1)
def media_ids():
    values = read('media')
    return {values[i:i+12] for i in range(0,len(values),12)}


def detail(identifier):
    match = re.fullmatch(r'(?:les|argus)-([a-f0-9]{2})[a-f0-9]{18}',identifier)
    if not match:
        return None
    return json.loads(read('detail/'+match[1])).get(identifier)
