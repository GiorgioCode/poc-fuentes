import {test,expect} from '@playwright/test';

test('El árbol incluye todo el catálogo y conserva las ramas al buscar',async({page,request})=>{
  const {layers}=await (await request.get('/api/layers')).json();
  await page.addInitScript(()=>localStorage.setItem('atlas-state',JSON.stringify({selected:[]})));
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto('/');
  const list=page.locator('#layer-list');
  const inputs=list.locator('input[data-layer]');
  await expect(inputs).toHaveCount(layers.length);
  expect(await inputs.evaluateAll(nodes=>nodes.map(n=>n.dataset.layer).sort())).toEqual(layers.map(l=>l.id).sort());
  await expect(list.locator(':scope > details')).toHaveCount(8);
  await expect(list).not.toContainText('Otras fuentes');
  const transport=list.locator('details[data-branch="Transporte y movilidad"]');
  await transport.locator('summary').first().press('Enter');
  const search=page.locator('#layer-search');
  await search.fill('aviacion adsb');
  await expect(inputs).toHaveCount(1);
  await expect(list.locator('[data-layer="aircraft"]')).toBeVisible();
  await search.fill('zzzzzzz');
  await expect(list).toContainText('No hay capas');
  await search.clear();
  await expect(transport).toHaveJSProperty('open',true);
  await expect(list.locator('[data-layer="aircraft"]')).toBeHidden();
  await page.locator('#expand-tree').click();
  await expect(list.getByRole('checkbox')).toHaveCount(layers.length);
  await page.setViewportSize({width:360,height:800});
  if(await page.locator('#sidebar').isHidden())await page.locator('#menu-toggle').click();
  expect(await page.locator('#sidebar').evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true);
  await page.locator('#collapse-tree').click();
  await expect(list.locator('details[open]')).toHaveCount(0);
});

test('Un fallo del catálogo conserva el error y permite reintentar sin perder las capas',async({page})=>{
  let attempts=0;
  await page.addInitScript(()=>localStorage.setItem('atlas-state',JSON.stringify({selected:[]})));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname!=='127.0.0.1')return route.abort();
    if(url.pathname==='/api/layers'&&++attempts===1)
      return route.fulfill({status:502,json:{detail:'API no disponible.'}});
    return route.continue();
  });
  await page.goto('/');
  await expect(page.locator('#layer-list')).toContainText('API no disponible.');
  await expect(page.locator('#layer-search')).toBeDisabled();
  await page.waitForTimeout(5200);
  await expect(page.locator('#layer-list')).not.toContainText('No hay capas');
  await page.getByRole('button',{name:'Reintentar'}).click();
  await expect(page.locator('#layer-list input[data-layer]').first()).toBeAttached();
  await expect(page.locator('#layer-search')).toBeEnabled();
});
