import asyncio
from unittest.mock import AsyncMock
import pytest
from backend.providers import modis, modis_periods

def layer(name, dates):
    return f"""<Layer><Identifier>MODIS_{name}_CorrectedReflectance_TrueColor</Identifier>
        <Dimension><Identifier>Time</Identifier><Value>{dates}</Value></Dimension></Layer>"""

def test_modis_uses_available_product_and_preserves_ranges():
    xml = '<Capabilities xmlns="urn:wmts">' + layer('Aqua', '2020-01-01/2020-01-12/P1D') + layer('Terra', '2020-01-01/2020-01-03/P1D') + '</Capabilities>'
    result = asyncio.run(modis(AsyncMock(text=AsyncMock(return_value=xml))))['raster']
    assert [p['name'] for p in result['products']] == ['Terra', 'Aqua']
    assert result['date'] == '2020-01-12'
    assert 'MODIS_Aqua_CorrectedReflectance_TrueColor/default/2020-01-12/' in result['tiles'][0]
    assert result['products'][0]['periods'] == [('2020-01-01','2020-01-03')]

def test_modis_identifies_single_days_and_rejects_empty_catalog():
    assert modis_periods('<Contents>'+layer('Terra','2020-01-01')+'</Contents>') == {'Terra':[('2020-01-01','2020-01-01')]}
    with pytest.raises(ValueError):
        modis_periods('<Contents/>')
