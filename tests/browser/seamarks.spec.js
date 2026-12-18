import {test,expect} from '@playwright/test';

// One point at the centre of a 4096-unit seamark tile, with a name, color and light period.
const tile=Buffer.from('GqEBeAIKB3NlYW1hcmsogCASFxIMAAABAQICAwMEBAUFGAEiBQmAIIAgGgRuYW1lIhAKDkJveWEgZGUgcHJ1ZWJhGgR0eXBlIg4KDGJ1b3lfbGF0ZXJhbBoFY29sb3IiBwoFZ3JlZW4aBWxpZ2h0IgcKBUZsLjNzGhRzZWFtYXJrOmxpZ2h0OnBlcmlvZCIDCgEzGgZvc21faWQiBwoFMTIzNDU=','base64');
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=','base64');

test('Señales marítimas con vista previa, ficha y atributos de la tesela',async({page})=>{
  const errors=[],artwork=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>localStorage.setItem('atlas-state',JSON.stringify({
    selected:['seamarks'],view:{center:[-58.3154296875,-34.633207911379586],zoom:12}
  })));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname==='127.0.0.1')return route.continue();
    if(url.hostname==='tiles.openseamap.org')artwork.push(url.pathname);
    if(url.hostname==='tiles.openwaters.io')return route.fulfill({
      body:url.pathname==='/seamap/12/1384/2468.pbf'?tile:Buffer.alloc(0),contentType:'application/x-protobuf'
    });
    return route.fulfill({body:pixel,contentType:'image/png'});
  });
  await page.goto('/');
  await expect(page.locator('[data-layer="seamarks"]')).toBeChecked();
  const box=await page.locator('#map').boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await expect(async()=>{
    await page.mouse.move(x+12,y);
    await expect(page.locator('.feature-preview')).toContainText('Boya de prueba',{timeout:300});
  }).toPass({timeout:8000});
  expect(artwork).toContain('/seamark/12/1384/2468.png');
  await page.getByRole('slider',{name:'Opacidad de Señalización marítima'}).press('ArrowLeft');
  await page.mouse.click(x,y);
  const details=page.locator('#detail-content');
  await expect(details).toContainText('Boya lateral');
  await expect(details).toContainText('Verde');
  await expect(details).toContainText('Fl.3s');
  await details.locator('summary').click();
  await expect(details.locator('details')).toContainText('seamark:light:period');
  await page.locator('#close-details').click();
  await page.locator('[data-layer="seamarks"]').uncheck();
  await expect(page.locator('.feature-preview')).toHaveCount(0);
  expect(errors).toEqual([]);
});
