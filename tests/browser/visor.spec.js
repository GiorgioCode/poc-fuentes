import {test,expect} from '@playwright/test';

// Isolated UI fixtures: these are never used by the application or live probes.
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=','base64');
const base={source:'Fuente de prueba automatizada',coverage:'Fixture aislada de pruebas',interval:60,state:'ready',stale:false,count:1,fetched_at:'2026-11-20T12:00:00Z',url:'https://example.org/'};
const definitions=[
  {id:'earthquakes',name:'Terremotos · últimas 24 h',group:'Ambiente',kind:'points',color:'#ff9174'},
  {id:'cctv',name:'Cámaras públicas',group:'CCTV y radios',kind:'points',color:'#42d5b0'},
  {id:'kiwisdr',name:'Receptores KiwiSDR',group:'CCTV y radios',kind:'points',color:'#ffbb65'},
  {id:'modis',name:'MODIS · color natural',group:'Imágenes',kind:'raster',color:'#92ca96'},
  {id:'aircraft',name:'Aeronaves · civiles y militares',group:'Aire y espacio',kind:'points',color:'#4ebdff'},
  {id:'vessels',name:'Buques AIS · Finlandia y Báltico',group:'Transporte',kind:'points',color:'#56dfed'},
  {id:'gdelt',name:'Acontecimientos internacionales',group:'Eventos y OSINT',kind:'points',color:'#ff935c'},
  {id:'ioda',name:'Anomalías de Internet',group:'Eventos y OSINT',kind:'points',color:'#65e4f2'},
  {id:'wikidata',name:'Entidades y relaciones',group:'Eventos y OSINT',kind:'tool',color:'#e8c3ff'},
  {id:'kev',name:'Vulnerabilidades explotadas',group:'Ciberamenazas',kind:'catalog',color:'#ff577d'},
  {id:'spaceweather',name:'Meteorología espacial · Kp',group:'Ambiente',kind:'indicator',color:'#ef9cff'},
].map(l=>({...base,...l}));

async function setup(page,selected=['earthquakes'],mobile=false,cameraType='image',multiple=false){
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  if(mobile)await page.setViewportSize({width:390,height:844});
  await page.addInitScript(selected=>{Object.defineProperty(globalThis,'Translator',{configurable:true,writable:true,value:undefined});if(location.host==='127.0.0.1:8765'&&!localStorage.getItem('atlas-state'))localStorage.setItem('atlas-state',JSON.stringify({selected,view:{center:[-50,-25],zoom:12}}));},selected);
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.host!=='127.0.0.1:8765'){
      if(url.hostname==='services.arcgisonline.com'&&url.pathname.includes('/MapServer/tile/'))return route.fulfill({body:pixel,contentType:'image/png'});
      if(url.hostname==='rx.example.org')return route.fulfill({body:'<html><body>Sintonizador de prueba</body></html>',contentType:'text/html'});
      if(url.href==='https://example.org/news')return route.fulfill({body:'<html><body><article><h1>Noticia de prueba</h1><p>Texto de la noticia para leer.</p></article></body></html>',contentType:'text/html'});
      if(url.pathname==='/portrait.svg')return route.fulfill({body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="640"><rect width="320" height="640" fill="green"/></svg>',contentType:'image/svg+xml'});
      if(/\.(png|jpg|jpeg)/.test(url.pathname))return route.fulfill({body:pixel,contentType:'image/png'});
      if(url.pathname.includes('/embed/'))return route.fulfill({body:'<html><body>Reproductor de prueba</body></html>',contentType:'text/html'});
      return route.abort();
    }
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/layers')return route.fulfill({json:{layers:definitions}});
    if(url.pathname==='/api/wikidata/search')return route.fulfill({json:{items:[{id:'Q100',name:'Entidad de prueba',description:'Resultado de búsqueda aislado'}]}});
    if(url.pathname==='/api/wikidata/entities/Q100')return route.fulfill({json:{id:'Q100',name:'Entidad de prueba',description:'Entidad pública de prueba',source_url:'https://www.wikidata.org/wiki/Q100',relations:[{property:'P17',relation:'País',target:'Q414',name:'Argentina'}],data:{type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[-50,-25]},properties:{id:'Q100',name:'Entidad de prueba'}}]}}});
    if(url.pathname==='/api/wikidata/entities/Q414')return route.fulfill({json:{id:'Q414',name:'Argentina',source_url:'https://www.wikidata.org/wiki/Q414',relations:[],data:{type:'FeatureCollection',features:[]}}});
    if(url.pathname==='/api/gdelt/fixture/related')return route.fulfill({json:{note:'Vínculo por URL publicada, sin causalidad.',events:[{name:'Evento relacionado de prueba',event_code:'190',event_date:'2026-11-19'}]}});
    if(url.pathname==='/api/gdelt/fixture/article')return route.fulfill({json:{available:true,title:'Noticia de prueba',paragraphs:['Texto de la noticia para leer.'],language:'en',source_url:'https://example.org/news'}});
    if(url.pathname==='/api/gdelt/fixture/translate')return route.fulfill({json:{available:true,title:'Noticia traducida al español',paragraphs:['Texto traducido para leer.'],language:'es',provider:'Argos / CTranslate2 local'}});
    const id=url.pathname.split('/').pop();
    if(url.pathname.startsWith('/api/layers/')){
      const layer=definitions.find(l=>l.id===id);
      if(id==='wikidata')return route.fulfill({json:{layer,tool:'wikidata'}});
      if(id==='spaceweather')return route.fulfill({json:{layer,summary:{kp:2.33,observed_at:'2026-11-20T09:00:00Z',G:'0',R:'0',S:'0'},history:[{kp:1},{kp:2.33}],items:[{name:'Kp fixture',description:'Boletín de prueba',observed_at:'2026-11-20T09:00:00Z'}]}});
      if(id==='kev')return route.fulfill({json:{layer,summary:{total:2,version:'test'},items:[{id:'CVE-2026-12345',name:'Vulnerabilidad de prueba',vendor:'Proveedor de prueba',product:'Producto A',ransomware:'Known',required_action:'Aplicar actualización publicada',source_url:'https://example.org/cve'},{id:'CVE-2026-54321',vendor:'Otro proveedor',product:'Producto B',ransomware:'Unknown'}]}});
      if(id==='modis')return route.fulfill({json:{layer,raster:{tiles:['https://example.org/default/2026-11-18/{z}/{y}/{x}.jpg'],maxzoom:9,date:'2026-11-18',attribution:'Fixture',dated:true,
        products:[
          {name:'Terra',periods:[['2025-01-01','2025-01-31']],tile:'https://example.org/Terra/default/2026-11-18/{z}/{y}/{x}.jpg'},
          {name:'Aqua',periods:[['2025-01-01','2026-11-18']],tile:'https://example.org/Aqua/default/2026-11-18/{z}/{y}/{x}.jpg'}
        ]}}});
      const props={id:'fixture',name:id==='cctv'?'Cámara de prueba':id==='kiwisdr'?'Radio de prueba':'Punto de prueba',source_url:id==='gdelt'?'https://example.org/news':'https://example.org/',system:'fixture',observed_at:['aircraft','vessels'].includes(id)?new Date().toISOString():'2026-11-20T12:00:00Z',...(id==='gdelt'?{topics:['military'],topic_evidence:[{topic:'military',label:'Militares',reason:'Actor militar identificado por GDELT (MIL).'}]}:{}),...(['aircraft','vessels'].includes(id)?{speed_knots:id==='aircraft'?400:12,course_deg:90,altitude_ft:30000,nav_status_code:0,mmsi:id==='vessels'?'123456789':undefined}: {})};
      const coords=multiple&&id==='kiwisdr'?[-49.98,-25]:[-50,-25];
      const features=[{type:'Feature',geometry:{type:'Point',coordinates:coords},properties:props}];
      if(multiple&&['cctv','kiwisdr'].includes(id))features.push({type:'Feature',geometry:{type:'Point',coordinates:[id==='cctv'?-50.02:-49.96,-25]},properties:{...props,id:'fixture-2',name:props.name+' 2'}});
      if(id==='kiwisdr')features.forEach((f,i)=>Object.assign(f.properties,{
        users:'1',users_max:'3',ext_api:2,receiver_url:i?'http://abc.proxy.kiwisdr.com':'https://rx.example.org'
      }));
      return route.fulfill({json:{layer,data:{type:'FeatureCollection',features},...(id==='aircraft'?{provider:url.searchParams.get('provider'),area:{lat:-25,lon:-50,radius_nm:250},quota:{used:1,limit:450,authenticated:url.searchParams.get('provider')==='adsb_lol',retry_at:'2026-11-20T12:03:00Z'}}:{}),coverage:id==='cctv'?[{code:'AR',name:'Argentina',count:1,note:'Fixture'}]:undefined}});
    }
    if(/^\/api\/cameras\/fixture(?:-2)?$/.test(url.pathname))return route.fulfill({json:{id,name:'Cámara de prueba'+(id==='fixture-2'?' 2':''),media_type:['mjpeg','portrait'].includes(cameraType)?'image':cameraType==='hls'?'video':cameraType,media_format:cameraType,media_url:cameraType==='portrait'?'https://example.org/portrait.svg':cameraType==='mjpeg'?'https://example.org/live.jpg?stream=1':cameraType==='hls'?'https://example.org/live?format=hls':cameraType==='video'?'https://example.org/video.mp4':'https://etraffic.dgt.es/camarasEtraffic/test.jpg',source_url:'https://example.org/',refresh_seconds:30,...(cameraType==='mjpeg'?{attribution:'Operador de prueba',catalog:'Live Environment Streams',catalog_url:'https://example.org/catalog',last_verified:'2026-06-21T01:34:50Z',approximate:true,coordinates_quality:'city'}:{})}});
    if(/^\/api\/cameras\/fixture(?:-2)?\/image$/.test(url.pathname))return route.fulfill({body:pixel,contentType:'image/png'});
    if(/^\/api\/receivers\/fixture(?:-2)?$/.test(url.pathname))return route.fulfill({json:{id,name:'Radio de prueba'+(id==='fixture-2'?' 2':''),receiver_url:'https://rx.example.org/',source_url:'https://rx.example.org/'}});
    return route.continue();
  });
  await page.goto('/');
  await expect(page.locator(`input[data-layer="${selected[0]}"]`)).toBeChecked({timeout:10000});
  await page.waitForTimeout(1200);
  return errors;
}
async function clickCenter(page){const box=await page.locator('#map').boundingBox();await page.mouse.click(box.x+box.width/2,box.y+box.height/2);await expect(page.locator('#details:visible, .source-window')).toHaveCount(1);}

test('capa, búsqueda, detalle y persistencia',async({page})=>{
  const errors=await setup(page);
  await expect(page.locator('#selection-count')).toHaveText('1 capa seleccionada');
  await clickCenter(page);
  await expect(page.locator('#detail-content')).toContainText('Punto de prueba');
  await page.getByRole('button',{name:'Cerrar detalles y detener reproducción'}).click();
  await page.locator('summary').filter({hasText:'Cámaras y radio'}).click();
  await page.locator('summary').filter({hasText:'Cámaras públicas y viales'}).click();
  await page.getByRole('checkbox',{name:'Cámaras públicas',exact:true}).check();
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).selected)).toContain('cctv');
  await page.getByRole('searchbox',{name:'Buscar capas'}).fill('MODIS');
  await expect(page.getByRole('checkbox',{name:'MODIS · color natural',exact:true})).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'Cámaras públicas',exact:true})).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('CCTV abre directamente, INFO muestra datos y cerrar libera el medio',async({page})=>{
  let images=0;page.on('request',r=>{if(r.url().includes('/api/cameras/fixture/image'))images++;});
  const errors=await setup(page,['cctv']);expect(images).toBe(0);
  await clickCenter(page);const modal=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});
  await expect(modal.locator('img')).toHaveCount(1);await expect.poll(()=>images).toBe(1);
  await expect(page.locator('#details')).toBeHidden();
  await expect(modal.locator('.source-info')).toBeHidden();
  await modal.getByRole('button',{name:'INFO',exact:true}).click();
  await expect(modal.locator('.source-info')).toBeVisible();
  await expect(modal.locator('.source-info')).toContainText('Fecha de captura');
  await modal.getByRole('button',{name:'Cerrar cámara'}).click();
  await expect(page.locator('.source-window img')).toHaveCount(0);expect(errors).toEqual([]);
});

test('mapas base cambian sin cerrar cámaras y conservan la selección',async({page})=>{
  const requests=[];page.on('request',r=>requests.push(r.url()));
  const errors=await setup(page,['cctv']);
  const selector=page.getByRole('combobox',{name:'Mapa base',exact:true});
  await expect(selector).toHaveValue('osm');
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap');
  await clickCenter(page);const camera=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});
  await dragWindow(page,camera,12,400);
  await selector.selectOption('satellite');
  await expect.poll(()=>requests.some(url=>url.includes('/World_Imagery/MapServer/tile/'))).toBe(true);
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('Esri');
  await expect(camera.locator('img')).toHaveCount(1);
  await selector.selectOption('topo');
  await expect.poll(()=>requests.some(url=>url.includes('a.tile.opentopomap.org'))).toBe(true);
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenTopoMap');
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).basemap)).toBe('topo');
  await expect(page.getByRole('checkbox',{name:'Cámaras públicas',exact:true})).toBeChecked();
  const state=await page.evaluate(()=>localStorage.getItem('atlas-state'));
  await page.addInitScript(state=>localStorage.setItem('atlas-state',state),state);
  await page.reload();await expect(selector).toHaveValue('topo');
  await expect(page.getByRole('checkbox',{name:'Cámaras públicas',exact:true})).toBeChecked();expect(errors).toEqual([]);
});

test('fallo de IGN cambia a OSM sin perder cámaras ni vista',async({page})=>{
  const errors=await setup(page,['cctv']);
  await clickCenter(page);const camera=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});
  await dragWindow(page,camera,12,400);
  await page.route('https://wms.ign.gob.ar/**',route=>route.fulfill({status:400,contentType:'text/html',body:'<h4>No space left on device</h4>'}));
  const selector=page.getByRole('combobox',{name:'Mapa base',exact:true});
  await selector.selectOption('ign');
  await expect(selector).toHaveValue('osm');
  await expect(page.locator('#basemap-status')).toContainText('IGN · Argenmap oscuro no respondió. Mostrando OpenStreetMap.');
  await expect(page.locator('#map-message')).toBeHidden();
  await expect(camera.locator('img')).toHaveCount(1);
  const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')));
  expect(state.basemap).toBe('osm');expect(state.view.zoom).toBe(12);expect(state.view.center).toEqual([-50,-25]);expect(errors).toEqual([]);
});

test('fallo de todas las alternativas muestra la fuente final y permite cerrar el aviso',async({page})=>{
  const errors=await setup(page,['earthquakes']);
  for(const pattern of ['https://tile.openstreetmap.org/**','https://a.tile.opentopomap.org/**','https://services.arcgisonline.com/**','https://wms.ign.gob.ar/**'])await page.route(pattern,route=>route.fulfill({status:503,body:'Unavailable'}));
  const selector=page.getByRole('combobox',{name:'Mapa base',exact:true});await selector.selectOption('ign');
  await expect(selector).toHaveValue('satellite');
  await expect(page.locator('#map-message')).toBeVisible();
  await expect(page.locator('#map-message')).toContainText('Esri · imágenes satelitales');
  await page.getByRole('button',{name:'Cerrar aviso del mapa'}).click();
  await expect(page.locator('#map-message')).toBeHidden();expect(errors).toEqual([]);
});

test('Kiwi permite elegir cupos publicados y excluir el proxy compartido',async({page})=>{
  const errors=await setup(page,['kiwisdr'],false,'image',true);
  const select=page.getByRole('combobox',{name:'Filtrar receptores KiwiSDR'});
  await select.selectOption('free');
  await expect(page.getByText(/2 receptores con cupo/)).toBeVisible();
  await select.selectOption('direct');
  await expect(page.getByText(/1 receptor con cupo/)).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).kiwiFilter)).toBe('direct');
  expect(errors).toEqual([]);
});

test('Kiwi se conecta directamente y sintoniza sin cerrar otras ventanas',async({page})=>{
  const errors=await setup(page,['kiwisdr']);
  await page.evaluate(()=>{
    const NativeSocket=window.WebSocket;
    window.WebSocket=class KiwiSocket {
      static OPEN=NativeSocket.OPEN;
      readyState=NativeSocket.OPEN;
      constructor(){queueMicrotask(()=>this.onopen?.());}
      send(raw){
        window.kiwiTestTune=JSON.parse(raw);
        const {freq}=window.kiwiTestTune;
        this.onmessage({data:JSON.stringify({rate:12000,freq,min:0,max:30000,spectrum:true})});
        const spectrum=new Uint8Array(1040).fill(115);
        spectrum.fill(130,900);
        spectrum.set([87,47,70,32]);
        const header=new DataView(spectrum.buffer);
        header.setUint32(4,Math.round((freq-30000/512)*1024*2**14/30000),true);
        header.setUint32(8,8,true);
        this.onmessage({data:spectrum.buffer});
        window.kiwiTestAudio=()=>{
          const audio=new Uint8Array(1034);audio.set([83,78,68]);
          this.onmessage({data:audio.buffer});
        };
      }
      close(){this.readyState=NativeSocket.CLOSED;this.onclose?.();}
    };
  });
  await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Radio de prueba',exact:true});
  await expect(modal.locator('.kiwi-plots canvas')).toHaveCount(2);
  await modal.getByRole('button',{name:'Conectar',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.kiwiTestTune?.freq)).toBe(7100);
  await modal.getByRole('button',{name:'Espectro',exact:true}).click();
  const floor=modal.getByRole('slider',{name:'Piso del espectro'});
  await expect(floor).toHaveAttribute('aria-valuenow','-149');
  await floor.press('ArrowDown');
  await expect(modal.getByRole('checkbox',{name:'Escala RF automática'})).not.toBeChecked();
  await expect(modal.getByRole('button',{name:'Grabar WAV'})).toBeDisabled();
  await page.evaluate(()=>window.kiwiTestAudio());
  await expect(modal.getByRole('status')).toHaveText('Audio conectado');
  await modal.getByRole('spinbutton',{name:'Frecuencia en kHz'}).fill('14200');
  await modal.getByRole('combobox',{name:'Modo de recepción'}).selectOption('usb');
  await modal.getByRole('button',{name:'Sintonizar'}).click();
  await expect.poll(()=>page.evaluate(()=>window.kiwiTestTune?.freq)).toBe(14200);
  expect(await page.evaluate(()=>window.kiwiTestTune.mode)).toBe('usb');
  await expect(floor).toHaveAttribute('aria-valuenow','-150');
  await modal.getByRole('spinbutton',{name:'Escuchar desde (kHz)'}).fill('14201');
  await modal.getByRole('spinbutton',{name:'Hasta (kHz)',exact:true}).fill('14203');
  await modal.getByRole('button',{name:'Aplicar rango'}).click();
  const tuning=await page.evaluate(()=>window.kiwiTestTune);
  expect(tuning.freq+tuning.low/1000).toBeCloseTo(14201,3);
  expect(tuning.freq+tuning.high/1000).toBeCloseTo(14203,3);
  const plot=await modal.getByLabel('Espectro de radio').boundingBox();
  const x=plot.x+plot.width/2,y=plot.y+plot.height/2;
  await page.mouse.move(x-12,y);await page.mouse.down();
  await page.mouse.move(x+12,y,{steps:4});await page.mouse.up();
  await expect.poll(()=>page.evaluate(()=>window.kiwiTestTune.high-window.kiwiTestTune.low)).toBeGreaterThan(3000);
  await modal.getByRole('button',{name:'Grabar WAV'}).click();
  await page.evaluate(()=>window.kiwiTestAudio());
  const stop=modal.getByRole('button',{name:/Detener/});
  await expect(stop).toContainText('0 s');
  await stop.click();
  const event=page.waitForEvent('download');
  await modal.getByRole('link',{name:'Descargar WAV'}).click();
  const downloaded=await event;
  const {readFile}=await import('node:fs/promises');
  const wave=await readFile(await downloaded.path());
  expect(wave.subarray(0,4).toString()).toBe('RIFF');
  expect(wave.readUInt32LE(24)).toBe(12000);
  expect(wave.readUInt32LE(40)).toBe(1024);
  await modal.getByRole('button',{name:'INFO',exact:true}).click();
  await expect(modal.locator('.source-info')).toContainText('Información del receptor');
  await expect(modal.locator('.kiwi-studio')).toHaveCount(1);
  await page.setViewportSize({width:390,height:844});
  await expect.poll(async()=>{const box=await modal.boundingBox();return box.x+box.width;}).toBeLessThanOrEqual(390);
  await page.setViewportSize({width:1440,height:960});
  await dragWindow(page,modal,400,80);
  await page.getByRole('checkbox',{name:'Receptores KiwiSDR',exact:true}).uncheck();
  await expect(page.locator('.source-window iframe')).toHaveCount(0);expect(errors).toEqual([]);
});

test('Kiwi sincroniza las perillas con el rango y adapta el panel al ancho de la ventana',async({page})=>{
  const errors=await setup(page,['kiwisdr']);
  await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Radio de prueba',exact:true});
  const panel=modal.getByRole('complementary',{name:'Filtros y señal'});
  await expect(panel).toBeVisible();
  const plot=await modal.locator('.kiwi-plots').boundingBox();
  expect((await panel.boundingBox()).x).toBeGreaterThan(plot.x+plot.width);
  const low=panel.getByRole('slider',{name:'Filtro bajo (Hz)'});
  await low.press('ArrowUp');
  await low.press('Shift+ArrowDown');
  await expect(low).toHaveAttribute('aria-valuenow','-2691');
  await expect(modal.getByRole('spinbutton',{name:'Escuchar desde (kHz)'})).toHaveValue('7097.309');
  await panel.getByRole('button',{name:'Estrecho'}).click();
  await expect(low).toHaveAttribute('aria-valuenow','-1740');
  const gain=panel.getByRole('slider',{name:'Ganancia manual'});
  const box=await gain.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y-20,{steps:4});await page.mouse.up();
  expect(Number(await gain.getAttribute('aria-valuenow'))).toBeGreaterThan(50);
  await expect(panel.getByRole('checkbox',{name:/Ganancia automática/})).not.toBeChecked();
  await panel.getByRole('button',{name:/Restablecer/}).click();
  await expect(gain).toHaveAttribute('aria-valuenow','50');
  await expect(low).toHaveAttribute('aria-valuenow','-2700');
  await expect(panel.getByRole('checkbox',{name:/Ganancia automática/})).toBeChecked();
  await modal.getByRole('combobox',{name:'Modo de recepción'}).selectOption('usb');
  await low.press('PageUp');
  await expect(low).toHaveAttribute('aria-valuenow','400');
  await low.dblclick();
  await expect(low).toHaveAttribute('aria-valuenow','300');
  await page.setViewportSize({width:390,height:844});
  await expect.poll(async()=> (await panel.boundingBox()).y).toBeGreaterThan((await modal.locator('.kiwi-plots').boundingBox()).y);
  for(const name of ['Recepción','Audio','Espectro']){
    await panel.getByRole('button',{name,exact:true}).click();
    expect(await modal.locator('.source-window-content').evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('Kiwi abre ventanas independientes y Esc vuelve al receptor sin perder los ajustes',async({page})=>{
  const errors=await setup(page,['kiwisdr']);
  await clickCenter(page);
  const radio=page.getByRole('dialog',{name:'Radio de prueba',exact:true});
  const cw=radio.getByRole('button',{name:'Morse CW'});
  await expect(radio.getByRole('log')).toHaveCount(0);
  await cw.click();
  const morse=page.getByRole('dialog',{name:'Decodificador Morse · CW'});
  await expect(morse).toBeVisible();
  await expect(morse).toHaveAttribute('aria-modal','false');
  await expect(cw).toHaveAttribute('aria-expanded','true');
  await expect(radio.getByRole('button',{name:'Conectar',exact:true})).toBeEnabled();
  await expect(morse).toContainText('Radio de prueba');
  await expect(morse).toContainText('Sin audio');
  await morse.getByRole('spinbutton',{name:'Tono (Hz)'}).fill('780');
  await page.keyboard.press('Escape');
  await expect(morse).toBeHidden();
  await expect(cw).toBeFocused();
  await radio.getByRole('button',{name:'RTTY'}).click();
  const rtty=page.getByRole('dialog',{name:'Decodificador RTTY · ITA2'});
  await expect(rtty.getByRole('spinbutton',{name:'Tono bajo (Hz)'})).toHaveValue('2125');
  await rtty.getByRole('checkbox',{name:'Invertir'}).check();
  await rtty.getByRole('button',{name:'Minimizar'}).click();
  await radio.getByRole('button',{name:'20 m',exact:true}).click();
  await cw.click();
  await expect(morse.getByRole('spinbutton',{name:'Tono (Hz)'})).toHaveValue('780');
  await expect(morse).toContainText('14.200 kHz · USB');
  await morse.getByRole('button',{name:'Cerrar decodificador'}).click();
  await radio.getByRole('button',{name:'RTTY'}).click();
  await expect(rtty.getByRole('checkbox',{name:'Invertir'})).toBeChecked();
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>rtty.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(radio).toBeVisible();
  await radio.getByRole('button',{name:'Cerrar receptor'}).click();
  await expect(page.locator('dialog.kiwi-decoder')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Kiwi filtra el WAV opcionalmente y decodifica el audio original sin cascada RF',async({page})=>{
  const errors=await setup(page,['kiwisdr']);
  await page.evaluate(()=>{
    window.WebSocket=class KiwiSocket {
      static OPEN=1;
      readyState=1;
      constructor(){queueMicrotask(()=>this.onopen?.());}
      send(){
        this.onmessage({data:JSON.stringify({rate:12000,spectrum:false})});
        window.playPair=(amplitude=7000,second=1209)=>{
          const audio=new Uint8Array(6010);audio.set([83,78,68]);
          const frame=new DataView(audio.buffer);
          for(let i=0;i<3000;i++){
            const t=i*2*Math.PI/12000;
            frame.setInt16(10+2*i,amplitude*(Math.sin(697*t)+Math.sin(second*t)));
          }
          this.onmessage({data:audio.buffer});
        };
        window.playPair(0);
      }
      close(){this.readyState=3;this.onclose?.();}
    };
  });
  await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Radio de prueba',exact:true});
  const click=name=>modal.getByRole('button',{name,exact:true}).click();
  await click('Conectar');
  const detector=modal.locator('.kiwi-auto');
  await page.waitForFunction(()=>typeof window.playPair==="function");
  await page.evaluate(()=>window.playPair());
  await expect(detector.locator('strong')).toHaveText('DTMF');
  await expect(detector.locator('pre')).toHaveText('[DTMF] 1');
  await page.evaluate(()=>window.playPair(0));
  const auto=detector.getByRole('checkbox');
  await auto.uncheck();
  await expect(detector.locator('strong')).toHaveText('Desactivada');
  await click('Borrar historial');
  await expect(detector.locator('pre')).toBeHidden();
  await auto.check();
  await page.evaluate(()=>{for(let i=0;i<4;i++)window.playPair(7000,0);});
  await expect(detector.locator('strong')).toHaveText('Tono continuo');
  await expect(detector.locator('pre')).toBeHidden();
  await page.evaluate(()=>window.playPair(0));
  const plot=modal.getByLabel('Espectro de audio',{exact:true});
  await expect(plot).toBeVisible();
  await plot.click();
  await expect(modal.getByRole('checkbox',{name:/Rechazo de tono/})).toBeChecked();
  const notch=modal.getByRole('spinbutton',{name:'Frecuencia de rechazo (Hz)'});
  expect(Number(await notch.inputValue())).toBeCloseTo(3000,-1);
  const box=await plot.boundingBox(),y=box.y+box.height/2;
  await page.mouse.move(box.x+box.width*.1,y);await page.mouse.down();
  await page.mouse.move(box.x+box.width*.45,y,{steps:3});await page.mouse.up();
  expect(Number(await modal.getByRole('spinbutton',{name:'Paso alto (Hz)'}).inputValue())).toBeCloseTo(600,-2);
  const lp=modal.getByRole('spinbutton',{name:'Paso bajo (Hz)'});
  expect(Number(await lp.inputValue())).toBeCloseTo(2700,-2);
  await modal.getByRole('button',{name:/Restablecer/}).click();
  await lp.fill('200');await lp.press('Enter');
  await click('Silenciar');
  const dtmf=page.getByRole('dialog',{name:'Decodificador DTMF'});
  const filtered=modal.getByRole('checkbox',{name:'Aplicar filtros al WAV'});
  const take=async()=>{
    await click('Grabar WAV');
    await expect(filtered).toBeDisabled();
    await click('DTMF');
    await expect(dtmf).toContainText('Escuchando');
    await dtmf.getByRole('button',{name:'Minimizar'}).click();
    await page.evaluate(()=>window.playPair());
    await click('DTMF');
    await expect(dtmf.getByRole('log')).toHaveText('1');
    await page.keyboard.press('Escape');
    await expect(modal.getByRole('status')).toHaveText('Audio conectado');
    await modal.getByRole('button',{name:/Detener/}).click();
    return modal.locator('.kiwi-download').evaluate(async a=>{
      const data=await (await fetch(a.href)).arrayBuffer();
      return Math.max(...Array.from(new Int16Array(data,44).slice(-1000),Math.abs));
    });
  };
  expect(await take()).toBeLessThan(150);
  await page.evaluate(()=>{window.playPair(0);window.playPair();});
  await click('DTMF');
  await expect(dtmf.getByRole('log')).toHaveText('1');
  await dtmf.getByRole('button',{name:'Borrar texto'}).click();
  await expect(dtmf.getByRole('log')).toHaveText('');
  await dtmf.getByRole('button',{name:'Cerrar decodificador'}).click();
  await filtered.uncheck();
  expect(await take()).toBeGreaterThan(12000);
  expect(errors).toEqual([]);
});

test('Kiwi permite esperar, cancelar y elegir otro receptor sin conectarlo automáticamente',async({page})=>{
  const errors=await setup(page,['kiwisdr']);
  await page.route('**/api/receivers/fixture/nearby?freq=14200',route=>route.fulfill({json:{
    receivers:[{id:'fixture-2',name:'Radio de prueba 2',location:'Estación cercana',distance:15,free:2}]
  }}));
  await page.evaluate(()=>{
    window.kiwiOpens=0;
    window.WebSocket=class KiwiSocket {
      static OPEN=1;
      readyState=1;
      constructor(){window.kiwiOpens++;queueMicrotask(()=>this.onopen?.());}
      send(){
        this.onmessage({data:JSON.stringify({error:'Receptor ocupado.',retry:true})});
      }
      close(){this.readyState=3;this.onclose?.();}
    };
  });
  await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Radio de prueba',exact:true});
  await modal.getByRole('button',{name:'20 m',exact:true}).click();
  await modal.getByRole('button',{name:'Estrecho',exact:true}).click();
  await expect(modal.getByRole('link',{name:'Abrir KiwiSDR original'})).toHaveAttribute('href',/f=14200usb/);
  await modal.getByRole('button',{name:'Conectar',exact:true}).click();
  await expect(modal.getByRole('status')).toHaveText('Receptor ocupado.');
  await modal.getByRole('button',{name:/Reintentar cada minuto/}).click();
  await expect(modal.getByRole('status')).toContainText('Quedan 10');
  await modal.getByRole('button',{name:'Cancelar espera'}).click();
  await expect(modal.getByRole('status')).toHaveText('Desconectado');
  await modal.getByRole('button',{name:'Conectar',exact:true}).click();
  await modal.getByRole('button',{name:/Buscar receptores/}).click();
  await modal.getByRole('button',{name:/Estación cercana · 15 km · 2 libres/}).click();
  await expect(page.getByRole('dialog',{name:'Radio de prueba 2'})).toBeVisible();
  const other=page.getByRole('dialog',{name:'Radio de prueba 2'});
  await expect(other.getByLabel('Frecuencia en kHz',{exact:true})).toHaveValue('14200');
  await expect(other.getByLabel('Modo de recepción')).toHaveValue('usb');
  await expect(other.getByRole('spinbutton',{name:'Filtro alto (Hz)'})).toHaveValue('1740');
  expect(await page.evaluate(()=>window.kiwiOpens)).toBe(2);
  expect(errors).toEqual([]);
});

test('video CCTV inicia automáticamente en su ventana y se libera al cerrar',async({page})=>{
  const errors=await setup(page,['cctv'],false,'video');await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});
  await expect(modal.locator('video')).toHaveCount(1);
  expect(await modal.locator('video').evaluate(v=>v.autoplay&&v.muted&&v.controls)).toBe(true);
  await modal.getByRole('button',{name:'Cerrar cámara'}).click();
  await expect(page.locator('.source-window video')).toHaveCount(0);expect(errors).toEqual([]);
});

test('MJPEG conserva URL y muestra atribución y precisión desde INFO',async({page})=>{
  const requests=[];page.on('request',r=>{if(r.url().startsWith('https://example.org/live.jpg'))requests.push(r.url());});
  await page.clock.install();
  const errors=await setup(page,['cctv'],false,'mjpeg');await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});
  await expect(modal).toContainText('Operador de prueba');
  await expect(modal.locator('.source-info')).toBeHidden();
  await modal.getByRole('button',{name:'INFO',exact:true}).click();
  await expect(modal.locator('.source-info')).toContainText('Posición aproximada de referencia');
  await expect(modal.locator('.source-info')).toContainText('Última verificación según catálogo (no captura)');
  await expect(modal.getByRole('link',{name:'Ver catálogo Live Environment Streams'})).toHaveAttribute('href','https://example.org/catalog');
  await expect(modal.locator('img')).toHaveAttribute('src','https://example.org/live.jpg?stream=1');
  await expect.poll(()=>requests.length).toBe(1);await page.clock.fastForward(65000);
  expect(requests).toEqual(['https://example.org/live.jpg?stream=1']);
  await modal.getByRole('button',{name:'Cerrar cámara'}).click();
  await expect(page.locator('.source-window img')).toHaveCount(0);expect(errors).toEqual([]);
});

test('HLS sin extensión se reconoce y conecta al pulsar el icono',async({page})=>{
  let manifests=0;page.on('request',r=>{if(r.url()==='https://example.org/live?format=hls')manifests++;});
  const errors=await setup(page,['cctv'],false,'hls');expect(manifests).toBe(0);await clickCenter(page);
  await expect.poll(()=>manifests).toBeGreaterThan(0);
  const modal=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});await expect(modal.locator('video')).toHaveCount(1);
  await modal.getByRole('button',{name:'Cerrar cámara'}).click();await expect(page.locator('.source-window video')).toHaveCount(0);expect(errors).toEqual([]);
});

test('ventana adapta proporción vertical y cabe en móvil',async({page})=>{
  const errors=await setup(page,['cctv'],true,'portrait');await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});
  await expect(modal).toHaveAttribute('data-orientation','portrait');
  const box=await modal.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);
  expect(await modal.evaluate(n=>getComputedStyle(n).getPropertyValue('--camera-aspect'))).toBe('0.5');
  await modal.getByRole('button',{name:'Cerrar cámara'}).click();expect(errors).toEqual([]);
});

async function dragWindow(page,modal,left,top){
  const header=await modal.locator('.source-window-header').boundingBox(),box=await modal.boundingBox();
  await page.mouse.move(header.x+40,header.y+15);await page.mouse.down();await page.mouse.move(header.x+40+left-box.x,header.y+15+top-box.y,{steps:10});await page.mouse.up();
}

test('varias cámaras y Kiwi conviven, se arrastran y cierran por separado',async({page})=>{
  const errors=await setup(page,['cctv','kiwisdr'],false,'image',true);
  const box=await page.locator('#map').boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.click(x,y);
  const camera=page.getByRole('dialog',{name:'Cámara de prueba',exact:true});await expect(camera.locator('img')).toHaveCount(1);
  await dragWindow(page,camera,12,80);expect((await camera.boundingBox()).x).toBeCloseTo(12,0);
  await page.mouse.click(x+116.5,y);
  const radio=page.getByRole('dialog',{name:'Radio de prueba',exact:true});await expect(radio.locator('.kiwi-studio')).toHaveCount(1);
  await dragWindow(page,radio,8,80);
  await page.mouse.click(x+233,y);
  const radio2=page.getByRole('dialog',{name:'Radio de prueba 2',exact:true});await expect(radio2.locator('.kiwi-studio')).toHaveCount(1);
  await expect(page.locator('.source-window')).toHaveCount(3);
  await radio2.getByRole('button',{name:'Cerrar receptor'}).click();
  await expect(page.locator('.source-window')).toHaveCount(2);await expect(camera.locator('img')).toHaveCount(1);await expect(radio.locator('.kiwi-studio')).toHaveCount(1);
  await radio.getByRole('button',{name:'Cerrar receptor'}).click();
  await page.mouse.click(x-116.5,y);
  const camera2=page.getByRole('dialog',{name:'Cámara de prueba 2',exact:true});await expect(camera2.locator('img')).toHaveCount(1);
  await expect(page.locator('.source-window')).toHaveCount(2);
  await camera2.getByRole('button',{name:'Cerrar cámara'}).click();
  await expect(camera.locator('img')).toHaveCount(1);
  await camera.getByRole('button',{name:'Cerrar cámara'}).click();await expect(page.locator('.source-window')).toHaveCount(0);expect(errors).toEqual([]);
});

test('MODIS cambia resolución real de teselas y conserva fecha, opacidad y detalle',async({page})=>{
  const tileRequests=[];page.on('request',request=>{const url=new URL(request.url());if(url.host==='example.org'&&url.pathname.endsWith('.jpg'))tileRequests.push(url.pathname);});
  const errors=await setup(page,['modis']);
  await expect.poll(()=>tileRequests.some(path=>/\/9\/\d+\/\d+\.jpg$/.test(path))).toBe(true);
  expect(tileRequests.some(path=>path.includes('/Aqua/default/2026-11-18/'))).toBe(true);
  await expect(page.getByText('NASA GIBS · MODIS Aqua',{exact:true})).toBeVisible();
  await page.locator('input[type=date]').fill('2024-12-31');
  await expect(page.getByText('Sin imágenes MODIS para esta fecha.')).toBeVisible();
  expect(tileRequests.some(path=>path.includes('/2024-12-31/'))).toBe(false);
  await page.getByRole('button',{name:'Volver a fecha automática'}).click();
  await expect(page.locator('input[type=date]')).toHaveValue('2026-11-18');
  const opacity=page.getByRole('slider',{name:'Opacidad de MODIS · color natural'});await opacity.fill('40');
  await page.locator('input[type=date]').fill('2025-01-10');await page.locator('input[type=date]').dispatchEvent('change');
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).dates.modis)).toBe('2025-01-10');
  await expect.poll(()=>tileRequests.some(path=>path.includes('/Terra/default/2025-01-10/'))).toBe(true);
  await expect(page.getByText('NASA GIBS · MODIS Terra',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).opacities.modis)).toBe(.4);
  const resolution=page.getByRole('combobox',{name:'Resolución máxima MODIS'});
  for(const zoom of [8,9,7]){
    tileRequests.length=0;await resolution.selectOption(String(zoom));
    await expect.poll(()=>tileRequests.some(path=>path.includes(`/2025-01-10/${zoom}/`))).toBe(true);
  }
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).modisMaxZoom)).toBe(7);
  // Preserve the saved state on reload instead of resetting it in setup's init script.
  const state=await page.evaluate(()=>localStorage.getItem('atlas-state'));
  await page.addInitScript(state=>localStorage.setItem('atlas-state',state),state);
  await page.reload();await expect(page.getByRole('combobox',{name:'Resolución máxima MODIS'})).toHaveValue('7');
  await expect(page.locator('input[type=date]')).toHaveValue('2025-01-10');
  await expect(page.getByRole('slider',{name:'Opacidad de MODIS · color natural'})).toHaveValue('40');
  expect(errors).toEqual([]);
});

test('móvil: menú accesible y sin desbordamiento horizontal',async({page})=>{
  await setup(page,['earthquakes'],true);
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.getByRole('button',{name:'Mostrar u ocultar capas'}).click();await expect(page.locator('#sidebar')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('SWPC muestra Kp global y boletines sin inventar un punto',async({page})=>{
  const errors=await setup(page);await page.locator('#expand-tree').click();await page.getByRole('checkbox',{name:'Meteorología espacial · Kp',exact:true}).check();
  await expect(page.locator('#details .kp-value')).toHaveText('2.33');
  await expect(page.locator('#details')).toContainText('G0');
  await page.getByText('Kp fixture ·', {exact:false}).click();await expect(page.locator('#details')).toContainText('Boletín de prueba');expect(errors).toEqual([]);
});

test('KEV permite filtrar y consultar la acción publicada',async({page})=>{
  const errors=await setup(page);await page.locator('#expand-tree').click();await page.getByRole('checkbox',{name:'Vulnerabilidades explotadas',exact:true}).check();
  await page.getByRole('searchbox',{name:'Buscar vulnerabilidades KEV'}).fill('CVE-2026-12345');
  await expect(page.locator('#details .result-button')).toHaveCount(1);
  await page.locator('#details .result-button').click();await expect(page.locator('#details')).toContainText('Aplicar actualización publicada');expect(errors).toEqual([]);
});

test('Wikidata permite buscar, ubicar y recorrer relaciones',async({page})=>{
  const errors=await setup(page);await page.locator('#expand-tree').click();await page.getByRole('checkbox',{name:'Entidades y relaciones',exact:true}).check();
  await page.getByRole('searchbox',{name:'Buscar entidades Wikidata'}).fill('Entidad');await page.getByRole('button',{name:'Buscar entidades',exact:true}).click();
  await page.getByRole('button',{name:/Entidad de prueba \(Q100\)/}).click();
  await page.getByRole('button',{name:'Ubicar entidad en el mapa'}).click();
  await expect(page.getByRole('checkbox',{name:'Entidades y relaciones',exact:true})).toBeChecked();
  await page.getByRole('button',{name:/País \(P17\)/}).click();await expect(page.locator('#detail-content h2')).toHaveText('Argentina');
  await expect(page.locator('#details')).toContainText('no publica coordenadas');expect(errors).toEqual([]);
});

test('GDELT abre la noticia y consulta detalles sólo al pedir más información',async({page})=>{
  let related=0;page.on('request',r=>{if(r.url().includes('/related'))related++;});
  const errors=await setup(page,['gdelt']);await clickCenter(page);
  const news=page.locator('.source-window[data-source-layer=gdelt]');
  await expect(news).toHaveAttribute('data-media-type','news');
  await expect(news.locator('article').getByRole('heading')).toHaveText('Noticia de prueba');
  await expect(news.locator('article')).toContainText('Texto de la noticia para leer.');
  await expect(news.locator('iframe')).toHaveCount(0);
  await expect(page.locator('#details')).toBeHidden();expect(related).toBe(0);
  await expect(news.locator('.data-table')).toHaveCount(0);
  await expect(news.getByRole('link',{name:'Leer noticia en el sitio original'})).toHaveAttribute('href','https://example.org/news');
  await news.getByRole('button',{name:'Más información',exact:true}).click();
  await expect(page.locator('#details')).toBeVisible();
  await expect(page.locator('#details')).toContainText('Evento relacionado de prueba');await expect(page.locator('#details')).toContainText('2026-11-19');
  const newsBox=await news.boundingBox(),detailsBox=await page.locator('#details').boundingBox();expect(newsBox.x+newsBox.width).toBeLessThanOrEqual(detailsBox.x);
  await page.getByRole('button',{name:'Cerrar detalles y detener reproducción'}).click();
  await expect(news.locator('article').getByRole('heading')).toBeVisible();
  await page.getByRole('checkbox',{name:'Acontecimientos internacionales',exact:true}).uncheck();await expect(news).toHaveCount(0);expect(errors).toEqual([]);
});

test('GDELT permite abrir y cerrar el panel derecho en móvil',async({page})=>{
  const errors=await setup(page,['gdelt'],true);await clickCenter(page);
  const news=page.locator('.source-window[data-source-layer=gdelt]');
  await news.getByRole('button',{name:'Más información',exact:true}).click();
  await expect(page.locator('#details')).toBeVisible();
  await page.getByRole('button',{name:'Cerrar detalles y detener reproducción'}).click();
  await news.getByRole('button',{name:'Cerrar noticia',exact:true}).click();await expect(news).toHaveCount(0);expect(errors).toEqual([]);
});

test('GDELT ofrece página y enlace original si el texto no está disponible',async({page})=>{
  const errors=await setup(page,['gdelt']);
  await page.route('**/api/gdelt/fixture/article',route=>route.fulfill({json:{available:false,note:'Texto no disponible'}}));
  await clickCenter(page);
  const news=page.locator('.source-window[data-source-layer=gdelt]');
  await expect(news.frameLocator('iframe').getByRole('heading')).toHaveText('Noticia de prueba');
  await expect(news).toContainText('El texto no está disponible');
  await expect(news.getByRole('link',{name:'Leer noticia en el sitio original'})).toHaveAttribute('href','https://example.org/news');
  await news.getByRole('button',{name:'Cerrar noticia'}).click();await expect(news).toHaveCount(0);expect(errors).toEqual([]);
});

test('filtrar aeronaves no consume otra consulta al proveedor',async({page})=>{
  let calls=0;page.on('request',r=>{if(r.url().includes('/api/layers/aircraft'))calls++;});
  const errors=await setup(page,['aircraft']);await expect(page.locator('#sidebar')).toContainText('Sin clave requerida');
  await expect(page.getByRole('combobox',{name:'Fuente de aeronaves'})).toHaveValue('adsb_fi');
  await page.getByRole('combobox',{name:'Filtrar aeronaves'}).selectOption('military');
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).aircraftFilter)).toBe('military');
  expect(calls).toBe(1);expect(errors).toEqual([]);
});

test('aeronaves permite elegir proveedor y conserva la elección',async({page})=>{
  const providers=[];page.on('request',r=>{const url=new URL(r.url());if(url.pathname==='/api/layers/aircraft')providers.push(url.searchParams.get('provider'));});
  const errors=await setup(page,['aircraft']);
  await page.getByRole('combobox',{name:'Fuente de aeronaves'}).selectOption('adsb_lol');
  await expect(page.locator('#sidebar')).toContainText('Clave configurada');expect(providers).toEqual(['adsb_fi','adsb_lol']);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).aircraftProvider)).toBe('adsb_lol');
  await page.addInitScript(()=>{const state=JSON.parse(localStorage.getItem('atlas-state'));state.aircraftProvider='adsb_lol';localStorage.setItem('atlas-state',JSON.stringify(state));});
  await page.reload();await expect(page.getByRole('combobox',{name:'Fuente de aeronaves'})).toHaveValue('adsb_lol');
  await expect(page.locator('#sidebar')).toContainText('Clave configurada');expect(providers.at(-1)).toBe('adsb_lol');expect(errors).toEqual([]);
});

test('hover de aeronave muestra proyección sin consumir otra consulta',async({page})=>{
  let calls=0;page.on('request',r=>{if(r.url().includes('/api/layers/aircraft'))calls++;});
  const errors=await setup(page,['aircraft']);const b=await page.locator('#map').boundingBox();
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
  await expect(page.locator('.feature-preview')).toContainText('Proyección +2 min');
  await expect(page.locator('.feature-preview')).toContainText('400 kn');
  expect(calls).toBe(1);
  await page.mouse.move(10,10);await expect(page.locator('.feature-preview')).toHaveCount(0);expect(errors).toEqual([]);
});

test('AIS informa cobertura, datos del buque y proyección accesible al tocar',async({page})=>{
  const errors=await setup(page,['vessels'],true);await clickCenter(page);
  await expect(page.locator('#details')).toContainText('MMSI 123456789');
  await expect(page.locator('#details')).toContainText('Proyección +5 min');
  await page.getByRole('button',{name:'Mostrar proyección en el mapa'}).click();
  await expect(page.locator('#details')).toBeHidden();await expect(page.locator('.feature-preview')).toContainText('Proyección +5 min');
  await page.getByRole('button',{name:'Mostrar u ocultar capas'}).click();
  await expect(page.locator('#sidebar')).toContainText('No cubre todos los mares');
  await page.getByRole('checkbox',{name:'Buques AIS · Finlandia y Báltico',exact:true}).uncheck();
  await expect(page.locator('.feature-preview')).toHaveCount(0);expect(errors).toEqual([]);
});

test('noticia traduce a español y alterna el original sin volver a consultar',async({page})=>{
  const errors=await setup(page,['gdelt']);let translations=0;page.on('request',r=>{if(r.url().includes('/translate?'))translations++;});await clickCenter(page);
  const news=page.locator('.source-window[data-media-type=news]');await news.getByRole('button',{name:'Traducir al español',exact:true}).click();
  await expect(news.locator('article h1')).toHaveText('Noticia traducida al español');await expect(news.locator('article')).toHaveAttribute('lang','es');
  await news.getByRole('button',{name:'Ver original',exact:true}).click();await expect(news.locator('article h1')).toHaveText('Noticia de prueba');
  await news.getByRole('button',{name:'Traducir al español',exact:true}).click();await expect(news.locator('article h1')).toHaveText('Noticia traducida al español');
  expect(translations).toBe(1);expect(errors).toEqual([]);
});

test('traducción agotada conserva el original y ofrece la página traducida',async({page})=>{
  const errors=await setup(page,['gdelt']);await page.route('**/api/gdelt/fixture/translate?*',r=>r.fulfill({status:429,json:{detail:'Cuota gratuita agotada'}}));await clickCenter(page);
  const news=page.locator('.source-window[data-media-type=news]');await news.getByRole('button',{name:'Traducir al español',exact:true}).click();await expect(news).toContainText('Cuota gratuita agotada');await expect(news.locator('article h1')).toHaveText('Noticia de prueba');
  await expect(news.getByRole('link',{name:'Traducir página original',exact:true})).toHaveAttribute('href',/translate.google.com\/translate\?.*tl=es/);expect(errors).toEqual([]);
});

test('traducción no depende del modelo del navegador',async({page})=>{
  const errors=await setup(page,['gdelt']);await page.evaluate(()=>{globalThis.Translator={availability:()=>{globalThis.nativeCalled=true;return new Promise(()=>{});}};});let translations=0;page.on('request',r=>{if(r.url().includes('/translate?'))translations++;});await clickCenter(page);
  const news=page.locator('.source-window[data-media-type=news]');await news.getByRole('button',{name:'Traducir al español',exact:true}).click();await expect(news.locator('article h1')).toHaveText('Noticia traducida al español');expect(translations).toBe(1);expect(await page.evaluate(()=>globalThis.nativeCalled)).toBeUndefined();expect(errors).toEqual([]);
});

test('grupo de noticias enumera URLs distintas y permite abrir varias',async({page})=>{
  const errors=await setup(page,['gdelt']);const layer=definitions.find(l=>l.id==='gdelt');
  const rows=Array.from({length:7},(_,i)=>({type:'Feature',geometry:{type:'Point',coordinates:[-50,-25]},properties:{id:i===0?'fixture':'group-'+i,name:'Evento '+i,topics:['military'],source_url:i<4?'https://example.org/news':'https://example.org/other-news'}}));
  await page.route('**/api/layers/gdelt',r=>r.fulfill({json:{layer,data:{type:'FeatureCollection',features:rows}}}));
  await page.route('**/api/gdelt/group-*/article',r=>r.fulfill({json:{available:true,title:'Otra noticia del grupo',paragraphs:['Texto de la otra noticia.'],language:'en'}}));
  await page.evaluate(()=>{const state=JSON.parse(localStorage.getItem('atlas-state'));state.view.zoom=2;localStorage.setItem('atlas-state',JSON.stringify(state));});await page.reload();await page.waitForTimeout(1300);await clickCenter(page);
  const group=page.locator('.source-window[data-media-type=news-list]');await expect(group).toContainText('2 noticias distintas · 7 registros');await expect(group.locator('.news-group-item')).toHaveCount(2);
  await group.locator('.news-group-item').first().click();await expect(page.locator('.source-window[data-media-type=news]')).toHaveCount(1);
  await group.locator('.source-window-header').click();await group.locator('.news-group-item').nth(1).click();await expect(page.locator('.source-window[data-media-type=news]')).toHaveCount(2);expect(errors).toEqual([]);
});

test('noticias coincidentes en una ubicación también permiten elegir cada URL',async({page})=>{
  const errors=await setup(page,['gdelt']);const layer=definitions.find(l=>l.id==='gdelt');
  await page.route('**/api/layers/gdelt',r=>r.fulfill({json:{layer,data:{type:'FeatureCollection',features:['one','two'].map(id=>({type:'Feature',geometry:{type:'Point',coordinates:[-50,-25]},properties:{id,name:id,topics:['intelligence'],source_url:'https://example.org/'+id}}))}}}));await page.reload();await page.waitForTimeout(1200);await clickCenter(page);
  await expect(page.locator('.source-window[data-media-type=news-list] .news-group-item')).toHaveCount(2);expect(errors).toEqual([]);
});

test('noticia sin idioma publicado se traduce automáticamente sólo al español',async({page})=>{
  const errors=await setup(page,['gdelt']);await page.route('**/api/gdelt/fixture/article',r=>r.fulfill({json:{available:true,title:'News without language metadata',paragraphs:['Public news paragraph.'],language:null}}));
  let requested='';await page.route('**/api/gdelt/fixture/translate?*',r=>{requested=r.request().url();return r.fulfill({json:{title:'Noticia en español',paragraphs:['Párrafo traducido.'],language:'es',source_language:'en',provider:'Argos / CTranslate2 local'}});});await clickCenter(page);
  const news=page.locator('.source-window[data-media-type=news]');await expect(news.getByRole('button',{name:'Traducir al español',exact:true})).toBeEnabled();await expect(news.getByRole('combobox',{name:'Idioma original de la noticia'})).toHaveValue('auto');
  await news.getByRole('button',{name:'Traducir al español',exact:true}).click();await expect(news.locator('article h1')).toHaveText('Noticia en español');expect(new URL(requested).searchParams.get('source')).toBe('auto');expect(new URL(requested).searchParams.get('target')).toBe('es');await expect(news).toContainText('Origen: Inglés');expect(errors).toEqual([]);
});


test('CCTV permite orientar una cámara sin datos, guardar por ID y restablecer',async({page})=>{
  const errors=await setup(page,['cctv']);
  const cone=page.locator('.camera-cones polygon');
  const all=page.getByRole('checkbox',{name:'Mostrar todos los conos visibles'});
  await all.check();
  await expect(cone).toHaveCount(0);
  await clickCenter(page);
  const modal=page.getByRole('dialog',{name:'Cámara de prueba'});
  await modal.getByRole('button',{name:'INFO'}).click();
  await expect(modal).toContainText('Orientación desconocida');
  await modal.getByLabel('Orientación en grados').fill('90');
  await modal.getByRole('button',{name:'Guardar'}).click();
  await expect(cone).toHaveAttribute('data-source','manual');
  await expect(cone).toHaveAttribute('data-bearing','90');
  const [start,left,right]=await cone.evaluate(el=>Array.from(el.points,p=>[p.x,p.y]));
  expect(left[0]).toBeGreaterThan(start[0]+70);
  expect(left[1]).toBeLessThan(start[1]);
  expect(right[1]).toBeGreaterThan(start[1]);
  await modal.getByRole('button',{name:'Cerrar cámara'}).click();
  await expect(cone).toHaveCount(1);
  await page.reload();
  await all.check();
  await expect(cone).toHaveAttribute('data-bearing','90');
  await clickCenter(page);
  await modal.getByRole('button',{name:'INFO'}).click();
  await modal.getByRole('button',{name:'Restablecer'}).click();
  await expect(cone).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('CCTV distingue los rumbos publicados y las estimaciones y limpia los conos',async({page})=>{
  const errors=await setup(page,['cctv']);
  await page.route('**/api/layers/cctv',route=>route.fulfill({json:{
    layer:definitions.find(layer=>layer.id==='cctv'),
    data:{type:'FeatureCollection',features:[
      {type:'Feature',geometry:{type:'Point',coordinates:[-50,-25]},properties:{id:'fixture',name:'Vista looking South West'}},
      {type:'Feature',geometry:{type:'Point',coordinates:[-49.98,-25]},properties:{id:'fixture-2',name:'Vista 2',camera_direction:'N'}},
      {type:'Feature',geometry:{type:'Point',coordinates:[-49.96,-25]},properties:{id:'fixture-3',name:'Northbound',direction:'Northbound'}}
    ]}
  }}));
  await page.reload();
  const cone=page.locator('.camera-cones polygon');
  const box=await page.locator('#map').boundingBox();
  await expect(async()=>{
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await expect(cone).toHaveAttribute('data-bearing','225',{timeout:250});
  }).toPass({timeout:8000});
  await expect(cone).toHaveAttribute('data-source','estimated');
  await page.mouse.move(10,10);
  await expect(cone).toHaveCount(0);
  await clickCenter(page);
  await page.mouse.move(10,10);
  await expect(cone).toHaveCount(1);
  await page.getByRole('button',{name:'Cerrar cámara'}).click();
  await expect(cone).toHaveCount(0);
  await page.getByRole('checkbox',{name:'Mostrar todos los conos visibles'}).check();
  await expect(cone).toHaveCount(2);
  await expect(page.locator('.camera-cones [data-source="published"]')).toHaveAttribute('data-bearing','0');
  await page.locator('[data-layer="cctv"]').uncheck();
  await expect(cone).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Finlandia conserva una orientación independiente para cada vista',async({page})=>{
  const layer={...base,id:'weathercams',independent:true,kind:'points',name:'Cámaras viales · Finlandia',group:'Radios y cámaras regionales',color:'#42d5b0'};
  await page.addInitScript(()=>localStorage.setItem('atlas-state',JSON.stringify({selected:['weathercams'],view:{center:[25,62],zoom:12}})));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname!=='127.0.0.1')return route.fulfill({body:pixel,contentType:'image/png'});
    if(url.pathname==='/api/layers')return route.fulfill({json:{layers:[layer]}});
    if(url.pathname==='/api/layers/weathercams')return route.fulfill({json:{layer,data:{type:'FeatureCollection',features:[
      {type:'Feature',geometry:{type:'Point',coordinates:[25,62]},properties:{id:'C1234567',name:'Estación de prueba',camera_views:'C1234567,C1234568'}}
    ]}}});
    return route.continue();
  });
  await page.goto('/');
  const box=await page.locator('#map').boundingBox();
  await expect(async()=>{
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    await expect(page.locator('#details')).toBeVisible({timeout:350});
  }).toPass({timeout:8000});
  const direction=page.getByLabel('Orientación en grados'),view=page.getByLabel('Vista de cámara');
  const cone=page.locator('.camera-cones polygon');
  await direction.fill('0');
  await direction.press('Enter');
  await expect(cone).toHaveAttribute('data-bearing','0');
  await view.selectOption('1');
  await expect(cone).toHaveCount(0);
  await direction.fill('180');
  await direction.press('Enter');
  await expect(cone).toHaveAttribute('data-bearing','180');
  await view.selectOption('0');
  await expect(cone).toHaveAttribute('data-bearing','0');
  await page.locator('#close-details').click();
  await expect(cone).toHaveCount(0);
});

test('CCTV aplica zoom digital, desplazamiento y reinicio',async({page})=>{
  const errors=await setup(page,['cctv'],false,'portrait');
  await clickCenter(page);
  const view=page.locator('.camera-viewport'),img=view.locator('img');
  await expect.poll(()=>img.evaluate(n=>n.naturalHeight)).toBe(640);
  await page.getByRole('button',{name:'Ampliar imagen'}).click();
  await expect(img).toHaveJSProperty('tagName','IMG');
  await view.press('ArrowDown');
  await expect.poll(()=>img.evaluate(n=>n.style.transform)).toContain('-32px) scale(1.5)');
  await view.press('0');
  await expect(page.getByRole('button',{name:'Restablecer imagen'})).toHaveText('1×');
  await expect(page.getByRole('button',{name:'Reducir imagen'})).toBeDisabled();
  expect(errors).toEqual([]);
});

test('CCTV filtra el índice Argus, abre globo y vuelve a imagen si falla el video',async({page})=>{
  const errors=await setup(page,['cctv']);
  const data={type:'FeatureCollection',features:[]};
  await page.route('**/api/layers/cctv**',route=>route.fulfill({json:{layer:definitions.find(l=>l.id==='cctv'),data,
    camera_index:{version:'a',pages:1,count:2,generated:'2026-07-24T00:00:00Z'}}}));
  await page.route('**/api/cameras/index/**',route=>route.fulfill({json:[
    ['fixture',-50,-25,'Vista norte','AR','Córdoba','Tránsito','A','dual','RN9'],
    ['fixture-2',-60,-30,'Costa','UY','Salto','Playa','B','image','']]}));
  await page.route('**/api/cameras/fixture',route=>route.fulfill({json:{id:'fixture',name:'Vista norte',media_type:'image',
    media_url:'https://example.org/portrait.svg',video_url:'https://example.org/failed.mp4'}}));
  await page.reload();
  await page.getByRole('searchbox',{name:'Buscar capas'}).fill('Cámaras públicas');
  const panel=page.locator('.camera-browser');
  await expect(panel).toContainText('1–2 de 2');
  await panel.getByLabel('Agregar país').selectOption('AR');
  await panel.getByLabel('Tipo de medio').selectOption('dual');
  await panel.getByLabel('Buscar cámara').fill('cordoba RN9');
  await expect(panel).toContainText('1–1 de 1');
  await panel.getByText('Globo 3D').click();
  await panel.getByText('Mapa 2D').click();
  await panel.getByText('Cámara al azar').click();
  await expect(page.locator('.source-window img')).toBeVisible();
  await expect(page.locator('.source-window')).toContainText('Video no disponible');
  await expect(page.getByRole('button',{name:'Cambiar a video'})).toBeVisible();
  expect(errors).toEqual([]);
});
