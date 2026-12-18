import os
os.environ["ATLAS_API_HOSTS"]="testserver,localhost,127.0.0.1"
import pytest
from backend import core


@pytest.fixture(autouse=True)
def private_test_configuration(tmp_path, monkeypatch):
    monkeypatch.setattr(core, 'CACHE_DIR', tmp_path)
    monkeypatch.setenv('ADSB_LOL_API_KEY', 'private-test-key-never-returned')
    monkeypatch.setenv('CAPAS_ADSB_DAILY_LIMIT', '450')
    monkeypatch.setenv('CAPAS_ADSB_MIN_INTERVAL', '180')
    monkeypatch.setenv('ATLAS_SERVICE_SECRET', 'a'*64)
