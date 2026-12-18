"""Independent, opt-in sources. Only reviewed endpoints are registered here."""
from functools import partial

LAYERS = []
ADAPTERS = {}
LOCAL = set()
REGIONAL = set()


def register(key, name, group, source, url, coverage, color, handler, *,
             kind="points", interval=86400, local=False, area=False, view=None,
             icon=None, credit=None):
    if key in ADAPTERS:
        raise ValueError(f"Fuente duplicada: {key}")
    ADAPTERS[key] = partial(handler, key)
    if local:
        LOCAL.add(key)
    if area:
        REGIONAL.add(key)
    LAYERS.append(dict(id=key, name=name, group=group, source=source, url=url,
                       coverage=coverage, color=color, kind=kind, interval=interval,
                       area_query=area, view=view, icon=icon or key, local=local,
                       credit=credit or source, independent=True))


from . import offline, imagery, events, regional, transport  # noqa: E402,F401
