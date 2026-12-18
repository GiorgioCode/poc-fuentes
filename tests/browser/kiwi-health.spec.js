import {test,expect} from '@playwright/test';

for(const fails of [false,true]){
  test('Kiwi muestra el pulso solo mientras verifica y lo quita al '+(fails?'fallar':'responder'),async({page})=>{
    const id='a'.repeat(20);
    const layer={id:'kiwisdr',name:'Receptores KiwiSDR',group:'CCTV y radios',source:'Prueba',
      kind:'points',interval:900,state:'ready',color:'#ffad33',coverage:'Prueba',count:1};
    let finish;
    const pending=new Promise(resolve=>{finish=resolve;});
    await page.addInitScript(()=>localStorage.setItem('atlas-state',JSON.stringify({selected:['kiwisdr'],view:{center:[0,0],zoom:12}})));
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.hostname!=='127.0.0.1')return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=','base64')});
      if(url.pathname==='/api/layers')return route.fulfill({json:{layers:[layer]}});
      if(url.pathname==='/api/layers/kiwisdr')return route.fulfill({json:{layer,data:{type:'FeatureCollection',features:[
        {type:'Feature',geometry:{type:'Point',coordinates:[0,0]},properties:{id,name:'Prueba',ext_api:2,users:0,users_max:2}}
      ]}}});
      if(url.pathname==='/api/receivers/status'){
        await pending;
        return fails?route.abort():route.fulfill({json:{receivers:[{id,state:'available'}]}});
      }
      return route.continue();
    });
    await page.goto('/');
    const ring=page.locator('.kiwi-check-ring'),label=page.locator('.kiwi-check-label');
    try{
      await expect(label).toBeVisible({timeout:8000});
      await expect(ring).toHaveCount(1);
      await expect.poll(()=>ring.evaluate(node=>getComputedStyle(node,'::before').animationName)).toBe('kiwi-ring');
      const box=await page.locator('#map').boundingBox();
      const position=await ring.evaluate(n=>n.getBoundingClientRect().toJSON());
      expect(position.x).toBeCloseTo(box.x+box.width/2+10,0);
      expect(position.y).toBeCloseTo(box.y+box.height/2-10,0);
      await page.emulateMedia({reducedMotion:'reduce'});
      await expect.poll(()=>ring.evaluate(node=>getComputedStyle(node,'::before').animationName)).toBe('none');
    }finally{finish();}
    await expect(label).toBeHidden();
    await expect(ring).toHaveCount(0);
  });
}
