"""Install the official Argos models used by the local Spanish news translator."""
import concurrent.futures
import json
import sys
import zipfile
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from backend.local_translation import MODEL_DIR, SOURCE_LANGUAGES


def install(item):
    source, target, entry = item
    folder = MODEL_DIR / 'packages' / f'{source}_{target}'
    archive = MODEL_DIR / 'downloads' / Path(entry['links'][0]).name
    if not (folder / 'model' / 'model.bin').exists() or not (folder / 'metadata.json').exists():
        archive.parent.mkdir(parents=True, exist_ok=True)
        if not archive.exists():
            temporary = archive.with_suffix('.part')
            with httpx.stream('GET', entry['links'][0], follow_redirects=True, timeout=180) as response:
                response.raise_for_status()
                with temporary.open('wb') as output:
                    for chunk in response.iter_bytes():
                        output.write(chunk)
            temporary.replace(archive)
        with zipfile.ZipFile(archive) as package:
            destination = (MODEL_DIR / 'packages').resolve()
            for name in package.namelist():
                if not (destination / name).resolve().is_relative_to(destination):
                    raise ValueError('Ruta inválida en paquete de traducción')
            package.extractall(destination)
        # Newer packages include their version in the directory name.
        if not folder.exists():
            metadata = next(p for p in (MODEL_DIR / 'packages').glob('*/metadata.json')
                            if json.loads(p.read_text()).get('from_code') == source
                            and json.loads(p.read_text()).get('to_code') == target)
            metadata.parent.rename(folder)
    archive.unlink(missing_ok=True)
    print(f'Modelo disponible: {source} → {target}', flush=True)


def main():
    response = httpx.get('https://raw.githubusercontent.com/argosopentech/argospm-index/main/index.json', timeout=30)
    response.raise_for_status()
    index = response.json()
    routes = []
    for source in sorted(SOURCE_LANGUAGES - {'es'}):
        target = 'es' if source in ('en', 'pt') else 'en'
        entry = next(p for p in index if p['from_code'] == source and p['to_code'] == target)
        routes.append((source, target, entry))
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(install, routes))
    # Install sentence splitters explicitly; runtime never downloads resources.
    splitter_dir = MODEL_DIR / 'splitters'
    splitter_dir.mkdir(parents=True, exist_ok=True)
    for source in sorted(SOURCE_LANGUAGES - {'es'}):
        filename = ('zh-hans' if source == 'zh' else source) + '.onnx'
        target = splitter_dir / filename
        if not target.exists():
            response = httpx.get('https://github.com/LibreTranslate/MiniSBD/releases/download/v0.0.1/' + filename,
                                 follow_redirects=True, timeout=60)
            response.raise_for_status()
            temporary = target.with_suffix('.part')
            temporary.write_bytes(response.content)
            temporary.replace(target)
    (MODEL_DIR / 'installed.json').write_text(json.dumps([
        {'source': source, 'target': target, 'version': entry['package_version'], 'url': entry['links'][0]}
        for source, target, entry in routes], indent=2))
    print('Traducción local al español preparada.', flush=True)


if __name__ == '__main__':
    main()
