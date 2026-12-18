"""Local settings. Secret values are never returned by API endpoints."""
import os
from .core import ROOT


def setting(name, default=""):
    if name in os.environ:
        return os.environ[name]
    try:
        for line in (ROOT / '.env').read_text().splitlines():
            key, sep, value = line.partition('=')
            if sep and key.strip() == name:
                return value.strip().strip('"').strip("'")
    except OSError:
        pass
    return default


def integer_setting(name, default, minimum=1, maximum=10000):
    try:
        return max(minimum, min(maximum, int(setting(name, str(default)))))
    except ValueError:
        return default
