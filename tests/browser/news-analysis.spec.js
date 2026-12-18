import {test,expect} from '@playwright/test';

// Fixtures belong exclusively to this browser suite. No live article or feed is used.
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=','base64');
const ids=['military','international','politics','resources','intelligence','cyber','terrorism','sanctions','infrastructure','organized_crime','influence'];
const layer={id:'gdelt',name:'Noticias · inteligencia y geografía',group:'Eventos y OSINT',kind:'points',color:'#ff935c',state:'ready',source:'Fuentes aisladas de prueba',interval:900,coverage:'Fixture de navegador',count:3};
const source={name:'BBC de prueba',url:'https://example.org/feed',state:'ready'};
const placed={name:'Buenos Aires',country_code:'AR',country:'Argentina',lat:-25,lon:-50,method:'text_city',precision:'city',approximate:true};
function dataset(){
  const published=new Date().toISOString();
  const articles=[
    {id:'rss-bbc',news_catalog:'rss',title:'Investigación de espionaje internacional de prueba',summary:'Resumen aislado de prueba sobre una investigación internacional.',publisher:'BBC Mundo',publisher_group:'BBC',published_at:published,date_at:published,date_kind:'published',source_url:'https://example.org/espionaje-uno',topics:['military','intelligence','cyber'],locations:[placed],location_status:'located'},
    {id:'rss-bbc-en',news_catalog:'rss',title:'Second report about the same investigation',publisher:'BBC World',publisher_group:'BBC',published_at:published,date_at:published,date_kind:'published',source_url:'https://example.org/espionaje-dos',topics:['military','intelligence'],locations:[],location_status:'unlocated'},
    {id:'gdelt-test',news_catalog:'gdelt',title:'Noticia indexada por GDELT · example.org',publisher:'DW de prueba',publisher_group:'DW',observed_at:published,date_at:published,date_kind:'observed',source_url:'https://example.org/espionaje-tres',topics:['military','intelligence'],locations:[placed],location_status:'located'},
  ];
  return {articles,groups:[{id:'investigation',title:'Investigación internacional · prueba',articles,publisher_count:2,article_count:3,topics:['intelligence'],latest_at:published}],map:{type:'FeatureCollection',features:articles.filter(article=>article.locations.length).map(article=>({type:'Feature',geometry:{type:'Point',coordinates:[-50,-25]},properties:{...article,name:article.title}}))},facets:{countries:[{value:'AR',label:'Argentina',count:2}],topics:ids.map(value=>({value,label:value,count:3})),publishers:[{value:'BBC Mundo',label:'BBC Mundo',count:1},{value:'BBC World',label:'BBC World',count:1},{value:'DW de prueba',label:'DW de prueba',count:1}]},summary:{article_count:3,located_count:2,map_point_count:2,group_count:1,gdelt_records:1},sources:[source],updated_at:published,history_partial:true,history_started_at:published,method:'Agrupación de prueba; familias editoriales compartidas cuentan una vez.',coverage:'Catálogo aislado de prueba'};
}

async function setup(page,{mobile=false}={}){
  const requests=[],errors=[];page.on('pageerror',error=>errors.push(error.message));
  if(mobile)await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{Object.defineProperty(globalThis,'Translator',{configurable:true,value:undefined});if(!localStorage.getItem('atlas-state'))localStorage.setItem('atlas-state',JSON.stringify({selected:['gdelt'],newsTopics:['military'],newsTopicsOnly:true,view:{center:[-50,-25],zoom:4}}));});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.host!=='127.0.0.1:8765')return /\.(png|jpg)|\/tile\//.test(url.pathname)?route.fulfill({body:pixel,contentType:'image/png'}):route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/layers')return route.fulfill({json:{layers:[layer]}});
    if(url.pathname==='/api/layers/gdelt')return route.fulfill({json:{layer,data:dataset().map}});
    if(url.pathname==='/api/news/analysis'){
      requests.push(Object.fromEntries(url.searchParams));
      if(url.searchParams.get('q')==='fallo')return route.fulfill({status:503,json:{detail:'Fuente de prueba temporalmente no disponible.'}});
      const data=dataset();if(url.searchParams.get('q')==='inexistente'||url.searchParams.get('topics')===''){data.articles=[];data.groups=[];data.map.features=[];}
      if(url.searchParams.get('located_only')==='true'){data.articles=data.articles.filter(article=>article.locations.length);data.groups=data.groups.map(group=>({...group,articles:data.articles}));}
      return route.fulfill({json:data});
    }
    if(/\/(?:news\/articles|gdelt)\/[^/]+\/article$/.test(url.pathname))return route.fulfill({json:{available:true,title:'Texto completo de la noticia de prueba',paragraphs:['Contenido del artículo de prueba para leer en el modal.'],language:'es',source_url:'https://example.org/espionaje-uno'}});
    return route.fulfill({status:404,json:{detail:'Ruta sin fixture'}});
  });
  await page.goto('/');if(mobile)await page.locator('#menu-toggle').click();await expect(page.locator('input[data-layer=gdelt]')).toBeChecked();await page.locator('#news-trends-button').click();
  const workspace=page.locator('.news-analysis-window');await expect(workspace).toBeVisible();await expect(workspace.locator('.news-analysis-status')).toContainText('3 noticias');
  return {workspace,requests,errors};
}

test('analizador unificado busca por texto, país y períodos de semana y mes',async({page})=>{
  const {workspace,requests,errors}=await setup(page);
  await expect(workspace.getByRole('searchbox',{name:'Buscar noticias por tópico, actor o lugar'})).toHaveAttribute('maxlength','180');
  await workspace.getByRole('searchbox',{name:'Buscar noticias por tópico, actor o lugar'}).fill('Irán');
  expect(requests).toHaveLength(1);await workspace.getByRole('button',{name:'Buscar noticias',exact:true}).click();
  await expect.poll(()=>requests.at(-1)?.q).toBe('Irán');
  await expect(workspace.getByRole('link',{name:/Ampliar esta búsqueda/})).toHaveAttribute('href',/news\.google\.com\/search\?.*q=Ir%C3%A1n/);
  await workspace.getByRole('combobox',{name:'País de las noticias'}).selectOption('AR');await expect.poll(()=>requests.at(-1)?.country).toBe('AR');
  await workspace.getByRole('combobox',{name:'Período de noticias'}).selectOption('168');await expect.poll(()=>requests.at(-1)?.hours).toBe('168');
  await workspace.getByRole('combobox',{name:'Período de noticias'}).selectOption('720');await expect.poll(()=>requests.at(-1)?.hours).toBe('720');
  await expect(workspace.locator('.news-analysis-history')).toContainText('Historial parcial');expect(errors).toEqual([]);
});

test('temas de inteligencia y selección vacía se consultan de forma explícita',async({page})=>{
  const {workspace,requests,errors}=await setup(page);await workspace.locator('.news-analysis-themes>summary').click();
  await workspace.getByRole('button',{name:'Inteligencia y seguridad',exact:true}).click();
  await expect.poll(()=>requests.at(-1)?.topics).toBe('intelligence,cyber,terrorism,sanctions,infrastructure,organized_crime,influence');
  await expect(workspace.getByRole('checkbox',{name:'Tema de análisis: Militares',exact:true})).not.toBeChecked();
  await workspace.getByRole('button',{name:'Ninguno',exact:true}).click();await workspace.getByRole('button',{name:'Buscar noticias',exact:true}).click();
  await expect.poll(()=>requests.at(-1)?.topics).toBe('');await expect(workspace.locator('.news-analysis-status')).toContainText('0 noticias');
  await workspace.getByRole('checkbox',{name:'Filtrar por los temas seleccionados'}).uncheck();await workspace.getByRole('button',{name:'Buscar noticias',exact:true}).click();
  await expect.poll(()=>Object.hasOwn(requests.at(-1)||{},'topics')).toBe(false);await expect(workspace.locator('.news-analysis-status')).toContainText('3 noticias');
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('atlas-state')).newsTopicsOnly)).toBe(false);
  await page.reload();await page.locator('#news-trends-button').click();await page.locator('.news-analysis-themes>summary').click();await expect(page.getByRole('checkbox',{name:'Filtrar por los temas seleccionados'})).not.toBeChecked();
  await expect(page.getByRole('checkbox',{name:'Tema de análisis: Ciberseguridad',exact:true})).not.toBeChecked();expect(errors).toEqual([]);
});

test('ranking cuenta familias editoriales, lee artículos y localiza resultados',async({page})=>{
  const {workspace,errors}=await setup(page);
  await expect(workspace.locator('.news-analysis-metrics>div').nth(1)).toHaveText('2Medios en resultados');
  await expect(workspace.locator('.news-analysis-group-metrics')).toContainText('2 medios · 3 noticias');
  await workspace.locator('.news-analysis-related>summary').click();await expect(workspace.locator('.news-analysis-related-list .news-analysis-article')).toHaveCount(3);
  await expect(workspace.locator('.news-analysis-related-list')).toContainText('Observada:');
  await workspace.getByRole('button',{name:'Leer noticia',exact:true}).first().click();
  const reader=page.locator('.source-window[data-media-type=news]');await expect(reader.locator('.news-reader')).toContainText('Texto completo de la noticia de prueba');
  await reader.getByRole('button',{name:'Cerrar noticia',exact:true}).click();
  await workspace.getByRole('button',{name:'Todas las noticias',exact:true}).click();await expect(workspace.locator('.news-analysis-results>.news-analysis-article')).toHaveCount(3);
  await workspace.getByRole('combobox',{name:'Medio de las noticias'}).selectOption('BBC World');await expect(workspace.locator('.news-analysis-status')).toContainText('1 noticia');await expect(workspace.getByRole('button',{name:'Ver resultados en el mapa',exact:true})).toBeDisabled();
  await workspace.getByRole('combobox',{name:'Medio de las noticias'}).selectOption('');await workspace.getByRole('button',{name:'Ubicar en el mapa',exact:true}).first().click();
  await expect(workspace).toHaveClass(/news-analysis-compact/);await expect(workspace.getByRole('button',{name:'Volver al analizador',exact:true})).toBeVisible();
  await workspace.getByRole('button',{name:'Volver al analizador',exact:true}).click();await expect(workspace).not.toHaveClass(/news-analysis-compact/);expect(errors).toEqual([]);
});

test('analizador conserva resultados al fallar y cabe en un teléfono',async({page})=>{
  const {workspace,errors}=await setup(page,{mobile:true});const box=await workspace.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);
  await workspace.getByRole('searchbox',{name:'Buscar noticias por tópico, actor o lugar'}).fill('fallo');await workspace.getByRole('button',{name:'Buscar noticias',exact:true}).click();
  await expect(workspace.locator('.news-analysis-status')).toContainText('Se conservan los resultados de la consulta anterior');await expect(workspace.locator('.news-analysis-group')).toHaveCount(1);
  await workspace.getByRole('searchbox',{name:'Buscar noticias por tópico, actor o lugar'}).fill('inexistente');await workspace.getByRole('button',{name:'Buscar noticias',exact:true}).click();
  await expect(workspace.locator('.news-analysis-empty')).toContainText('No hay noticias que coincidan');expect(errors).toEqual([]);
});
