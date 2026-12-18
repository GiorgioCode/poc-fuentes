"""Build the private camera catalog. No camera or operator is contacted."""
import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from backend.camera_index import INDEX, media_id
from backend.cameras import ARGUS_PATH, LIVE_STREAMS_PATH, parse_argus, parse_live_streams


def encode(data):
    return json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()


def build(path, argus_path):
    seen=set()
    counts=Counter()
    countries=Counter()
    buckets={f'{i:02x}':[] for i in range(256)}
    page=[]
    pages=0
    with ZipFile(path,'w') as archive:
        def write(name,content):
            archive.writestr(ZipInfo(name),content,compress_type=ZIP_DEFLATED,compresslevel=5)
        for source,parse in [(LIVE_STREAMS_PATH,parse_live_streams),(argus_path,parse_argus)]:
            raw=json.loads(source.read_bytes())
            points=parse(raw)
            if source==argus_path:
                generated=raw['metadata']['generated']
            del raw
            for point in points:
                p=point['properties']
                key=media_id(p['media_url'])
                if key in seen:
                    continue
                seen.add(key)
                counts[p['catalog']]+=1
                countries[p['country']]+=1
                lon,lat=point['geometry']['coordinates']
                identifier=p['id']
                p.update(longitude=lon,latitude=lat)
                buckets[identifier.split('-')[1][:2]].append(encode(identifier)+b':'+encode(p))
                mode='dual' if p.get('video_url') else 'mjpeg' if p.get('media_format')=='mjpeg' and p['media_type']=='image' else p['media_type']
                page.append([identifier,lon,lat,p['name'],p['country'],p.get('location') or '',p['category'],p['provider'],mode,p.get('route') or ''])
                if len(page)==12000:
                    write('map/'+str(pages),encode(page))
                    pages+=1
                    page=[]
            print(source.name, len(points),'válidas,',len(seen),'únicas acumuladas',flush=True)
            del points
        if page:
            write('map/'+str(pages),encode(page))
            pages+=1
        for bucket,items in buckets.items():
            write('detail/'+bucket,b'{'+b','.join(items)+b'}')
        write('media',b''.join(sorted(seen)))
        meta=dict(pages=pages,count=len(seen),countries=countries,catalogs=counts,generated=generated,
                  version=hashlib.sha256(argus_path.read_bytes()).hexdigest()[:16])
        write('manifest.json',encode(meta))
    print('Páginas:',pages,'· bytes:',path.stat().st_size,flush=True)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--refresh',action='store_true',help='Actualizar desde la publicación oficial de Argus')
    args=parser.parse_args()
    with TemporaryDirectory(dir=INDEX.parent) as folder:
        path=Path(folder)/INDEX.name
        source=ARGUS_PATH
        if args.refresh:
            import httpx
            from backend.core import iso
            info=ARGUS_PATH.with_suffix('.source.json')
            meta=json.loads(info.read_text())
            source=Path(folder)/ARGUS_PATH.name
            with httpx.stream('GET',meta['url'],timeout=90) as response,source.open('wb') as out:
                response.raise_for_status()
                for block in response.iter_bytes():
                    out.write(block)
                    if out.tell()>200_000_000:
                        raise ValueError('Catálogo demasiado grande')
            data=json.loads(source.read_bytes())
            if len(data['features'])<meta['features']*.8:
                raise ValueError('Descarga incompleta o reducción de más del 20%')
            meta.update(downloaded_at=iso(),features=len(data['features']),catalog_generated_at=data['metadata']['generated'],
                        sha256=hashlib.sha256(source.read_bytes()).hexdigest())
            del data
        build(path,source)
        if args.refresh:
            source.replace(ARGUS_PATH)
            info.write_text(json.dumps(meta,indent=2,ensure_ascii=False)+'\n')
        path.replace(INDEX)

if __name__=='__main__':
    main()
