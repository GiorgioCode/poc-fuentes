import {cameraBrowser} from './camera-browser';
import type {IndexInfo} from './camera-worker';
import {setupKiwiHealth,kiwiLegend} from './kiwi-health';
import {setupCones,isCamera,coneControl,cameraVisibility,cameraEditor,hoverCamera} from './camera-cones';
import * as maplibregl from 'maplibre-gl';
import {GeoJSONSource, RasterTileSource, Map as GLMap} from 'maplibre-gl';
import {openCamera, openReceiver, openNews, openNewsGroup, closeSourceWindows, closeTopSourceWindow} from './source-windows';
import {closeTopDecoder} from './kiwi-decoder-dialogs';
import {trackMapStatus} from './map-status';
import {BASEMAP_LAYER, basemapSource, basemapLabel, getBasemap, setupBasemaps} from './basemaps';
import {legendIcon, registerMarker} from './markers';
import {renderIntelligence, openEntity, relatedNews, type IntelligenceHost} from './intelligence';
import {setupFeaturePreview,featureFacts} from './feature-preview';
import {ageText,motionProjection} from './motion';
import {NEWS_TOPICS,INTELLIGENCE_TOPICS,selectedNewsTopics,filterNews,articleCount,topicNames,readArray,groupNews} from './news-topics';
import {openNewsTrends} from './news-trends';
import {type AtlasMetadata,type ImageSource,extraLabels,photoPanel,terrain,featureList} from './atlas';
import {sourceTree} from './source-tree';
import {bindSeamarks,seamarkFields} from './seamarks';


type Props = Record<string, any>;
type Layer = AtlasMetadata & {id:string;name:string;group:string;color:string;kind:string;interval:number;source:string;coverage:string;url:string;state:string;count:number|null;fetched_at?:string;attempted_at?:string;error?:string;stale:boolean};
type Payload = {camera_index?:IndexInfo;layer:Layer;data?:GeoJSON.FeatureCollection;raster?:ImageSource;vector?:maplibregl.VectorSourceSpecification;note?:string;coverage?:{code:string;name:string;count:number;note:string}[];diagnostics?:Props[];summary?:Props;history?:Props[];items?:Props[];tool?:string;provider?:string;area?:{lat:number;lon:number;radius_nm?:number};quota?:Props;deferred?:boolean};
const $ = <T extends HTMLElement = HTMLElement>(id:string) => document.getElementById(id) as T;
maplibregl.setWorkerUrl('/maplibre-worker.mjs');
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string,className?:string){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;}
function safeUrl(value:unknown): string|null {try{const u=new URL(String(value));return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function link(text:string,url:unknown){const a=el('a',text,'external-link');a.href=safeUrl(url)||'#';a.target='_blank';a.rel='noopener noreferrer';return a;}
function date(value:unknown){if(!value)return 'No publicada';const d=new Date(String(value));return Number.isNaN(d.valueOf())?'No publicada':d.toLocaleString('es-AR',{timeZoneName:'short'});}
async function api<T>(path:string):Promise<T>{const r=await fetch(path);if(!r.ok){const d=await r.json().catch(()=>({detail:r.statusText}));throw Error(d.detail||r.statusText);}return r.json();}
function readState(){try{return JSON.parse(localStorage.getItem('atlas-state')||'{}');}catch{return {};}}
const stored=readState();
let basemapId=getBasemap(stored.basemap).id;
const modisLevels=[{zoom:9,label:'Máximo · ≈306 m/píxel'},{zoom:8,label:'Medio · ≈612 m/píxel'},{zoom:7,label:'Bajo · ≈1,2 km/píxel'}];
let modisMaxZoom=modisLevels.some(level=>level.zoom===stored.modisMaxZoom)?stored.modisMaxZoom:9;
let aircraftArea:{lat:number;lon:number;radius:number}|undefined=stored.aircraftArea;
let aircraftProvider:string=['adsb_fi','adsb_lol'].includes(stored.aircraftProvider)?stored.aircraftProvider:'adsb_fi';
let aircraftFilter:string=stored.aircraftFilter||'all';
let kiwiFilter:string=['free','direct'].includes(stored.kiwiFilter)?stored.kiwiFilter:'all';
function showKiwi(p:Props){
  if(kiwiFilter==='all')return true;
  if(!(Number(p.ext_api)>0&&Number(p.users)>=0&&Number(p.users)<Number(p.users_max)))return false;
  if(kiwiFilter==='free')return true;
  const url=safeUrl(p.receiver_url);
  return !!url&&!/\.proxy2?\.kiwisdr\.com$/.test(new URL(url).hostname);
}
let newsTopics:string[]=Array.isArray(stored.newsTopics)?selectedNewsTopics(stored.newsTopics):NEWS_TOPICS.map(([key])=>key);
let newsTopicsOnly=typeof stored.newsTopicsOnly==='boolean'?stored.newsTopicsOnly:true;
const selected = new Set<string>(Array.isArray(stored.selected)?stored.selected:['earthquakes']);
let browserPanel:ReturnType<typeof cameraBrowser>|undefined;
function closeBrowser(){browserPanel?.destroy();browserPanel=undefined;}
let map:GLMap|undefined, layers:Layer[]=[], ready=false, panelToken=0;
let mapStatus:ReturnType<typeof trackMapStatus>|undefined;
let featurePreview:ReturnType<typeof setupFeaturePreview>|undefined;
const payloads = new Map<string,Payload>(), pending=new Set<string>(), nextPoll=new Map<string,number>(), opacities:Record<string,number>=stored.opacities||{}, dates:Record<string,string>=stored.dates||{};
const groupState=new Map<string,boolean>();
const queryCentres=new Map<string,{lat:number;lon:number}>();
const pointHandlers=new Set<string>();
let newsMapData:GeoJSON.FeatureCollection|undefined,newsMapSignature='';
const newsMapArticles=new Map<string,Props>();
function save(){try{localStorage.setItem('atlas-state',JSON.stringify({basemap:basemapId,selected:[...selected],opacities,dates,modisMaxZoom,aircraftArea,aircraftProvider,aircraftFilter,kiwiFilter,newsTopics,newsTopicsOnly,view:map?{center:map.getCenter().toArray(),zoom:map.getZoom()}:stored.view}));}catch{/* storage may be disabled */}}
let detailController=new AbortController();
function closeDetails() {detailController.abort();panelToken++;featurePreview?.clear();$('details').hidden=true;$('details').classList.remove('news-details');map?.resize();}
function panel(kind:string,title:string){detailController.abort();detailController=new AbortController();panelToken++;$('details').classList.remove('news-details');$('detail-kind').textContent=kind;$('details').hidden=false;const c=$('detail-content');c.replaceChildren(el('h2',title));map?.resize();return {c,token:panelToken};}
const states:Record<string,string>={not_loaded:'Sin consultar',ready:'Disponible',partial:'Cobertura parcial',empty:'Sin elementos',stale:'Caché anterior',unavailable:'Fuente no disponible'};
function statusText(layer:Layer){return pending.has(layer.id)?'Consultando fuente…':states[layer.state]||layer.state;}
function updateStatus(){const count=[...selected].filter(id=>layers.some(l=>l.id===id)).length;$('selection-count').textContent=count===1?'1 capa seleccionada':`${count} capas seleccionadas`;$('active-status').textContent=`${count} ${count===1?'capa activa':'capas activas'} · ${pending.size} consultas en curso`;}

function modisProduct(raster:ImageSource){
  const day=dates.modis||raster.date;
  return raster.products?.find(product=>product.periods.some(([start,end])=>start<=day&&day<=end));
}

let previousFilter='';
function renderLayers(){
  if(!layers.length)return;
  const list=$('layer-list'), filter=$<HTMLInputElement>('layer-search').value.trim();
  const focus=document.activeElement;
  const focusedLayer=focus instanceof HTMLInputElement ? focus.dataset.layer : undefined;
  const focusedBranch=focus?.closest('summary')?.parentElement?.dataset.branch;
  // Read native details synchronously. A queued toggle can arrive after a search replaced the tree.
  const state=filter ? new Map<string,boolean>() : groupState;
  if(!previousFilter||previousFilter===filter){
    const prior=previousFilter?state:groupState;
    for(const node of list.querySelectorAll<HTMLDetailsElement>('details[data-branch]')){
      prior.set(node.dataset.branch!,node.open);
    }
  }
  previousFilter=filter;
  const tree=sourceTree(layers,filter);
  const branches:HTMLDetailsElement[]=[];
  let restore:HTMLElement|undefined;
  function branch(title:string,key:string,items:Layer[]){
    const active=items.filter(l=>selected.has(l.id)).length;
    const node=el('details',undefined,'source-branch');
    node.dataset.branch=key;
    node.open=state.get(key)??(!!filter||active>0);
    const summary=el('summary');
    const badge=el('small',active?active+' / '+items.length:String(items.length),active?'has-active':'');
    badge.setAttribute('aria-label',active+' de '+items.length+' activas');
    summary.append(el('span',title),badge);
    if(key===focusedBranch)restore=summary;
    node.append(summary);
    branches.push(node);
    return node;
  }
  list.replaceChildren();
  for(const [topic,groups] of tree){
    const root=branch(topic,topic,[...groups.values()].flat());
    list.append(root);
    for(const [name,items] of groups){
      const section=branch(name,topic+'/'+name,items);
      root.append(section);
      for(const item of items)section.append(layerRow(item));
    }
  }
  $('tree-actions').hidden=!tree.size;
  $('expand-tree').onclick=()=>{for(const node of branches)node.open=true;};
  $('collapse-tree').onclick=()=>{for(const node of branches)node.open=false;};
  if(!tree.size)list.append(el('p','No hay capas que coincidan.','muted'));
  restore?.focus({preventScroll:true});
  updateStatus();

  function layerRow(l:Layer){
      const row=el('div',undefined,`layer${selected.has(l.id)?' selected':''}`), label=el('label',undefined,'layer-row');
      const swatch=legendIcon(l.id,l.color,l.icon);
      const check=el('input');check.type='checkbox';check.checked=selected.has(l.id);check.dataset.layer=l.id;check.setAttribute('aria-label',l.name);check.onchange=()=>toggle(l.id,check.checked);
      if(focusedLayer===l.id)restore=check;
      label.append(swatch,el('span',l.name,'layer-title'),check);row.append(label);
      const sub=el('div',undefined,'layer-sub');const state=el('span',statusText(l),`layer-state${l.error?' error':''}`);sub.append(state,document.createTextNode(l.count===null?'':` · ${l.count.toLocaleString('es-AR')}`));if(selected.has(l.id)||l.state!=='not_loaded')row.append(sub);
      if(selected.has(l.id)&&l.fetched_at)row.append(el('p','Consulta: '+ageText(l.fetched_at)+(l.stale?' · datos anteriores':''),'layer-sub'));
      if(['tool','catalog','indicator'].includes(l.kind))row.append(el('p',l.kind==='tool'?'Consulta de entidades':l.kind==='catalog'?'Catálogo sin coordenadas':'Indicador planetario','layer-sub'));
      if(selected.has(l.id)){
        const controls=el('div',undefined,'layer-controls');
      const info=el('button',l.id==='gdelt'?'Abrir información y noticias':l.kind==='catalog'?'Consultar catálogo KEV':l.kind==='indicator'?'Ver Kp y boletines':l.kind==='tool'?'Buscar entidades y relaciones':'Fuente, cobertura y detalles');info.onclick=()=>l.id==='gdelt'?openNewsTool():showLayer(l.id);controls.append(info);
        if(l.independent){
          controls.append(el('p',l.coverage,'detail-note'));
          if(l.view){
            const [lon,lat,zoom]=l.view;
            const jump=el('button','Ver zona de referencia');
            jump.onclick=()=>map?.flyTo({center:[lon,lat],zoom});controls.append(jump);
          }
          if(l.area_query){
            const refresh=el('button','Consultar en el centro del mapa');
            refresh.disabled=pending.has(l.id);
            refresh.onclick=()=>{queryCentres.delete(l.id);void loadLayer(l.id);};controls.append(refresh);
            const area=payloads.get(l.id)?.area;
            if(area)controls.append(el('p','Centro consultado · '+area.lat.toFixed(4)+'°, '+area.lon.toFixed(4)+'°','detail-note'));
          }
        }
        if(['raster','polygon','line','dem'].includes(l.kind)){
          const opacity=el('label',l.kind==='dem'?'Intensidad':'Opacidad'), range=el('input');range.type='range';range.min='0';range.max='100';range.value=String((opacities[l.id]??(l.id==='night'?.35:l.id==='seamarks'?1:.65))*100);range.setAttribute('aria-label',(l.kind==='dem'?'Intensidad de ':'Opacidad de ')+l.name);
          range.oninput=()=>{opacities[l.id]=Number(range.value)/100;applyOpacity(l);save();};opacity.append(range);controls.append(opacity);
        }
        if(l.id==='modis'||payloads.get(l.id)?.raster?.dated){
          const labelDate=el('label','Fecha de imagen (UTC)'), input=el('input');input.type='date';input.min=l.id==='viirs'?'2023-01-01':l.id==='modis'?'2000-02-24':'2013-01-01';input.max=new Date().toISOString().slice(0,10);input.value=dates[l.id]||payloads.get(l.id)?.raster?.date||'';
          const raster=payloads.get(l.id)?.raster;
          const status=el('p',undefined,'detail-note');
          const updateProduct=()=>{
            if(l.id!=='modis'||!raster?.products)return;
            const current=modisProduct(raster);
            status.textContent=current?'NASA GIBS · MODIS '+current.name:'Sin imágenes MODIS para esta fecha.';
          };
          input.onchange=()=>{
            if(input.validity.valid&&input.value){
              dates[l.id]=input.value;updateProduct();drawLayer(l.id);save();
            }
          };
          labelDate.append(input);controls.append(labelDate);
          if(l.id==='modis'&&raster?.products){updateProduct();controls.append(status);}
          const reset=el('button','Volver a fecha automática');
          reset.onclick=()=>{delete dates[l.id];drawLayer(l.id);save();renderLayers();};controls.append(reset);
        }
        if(l.id==='modis'){
          const labelResolution=el('label','Resolución máxima MODIS'),resolution=el('select');resolution.setAttribute('aria-label','Resolución máxima MODIS');
          for(const level of modisLevels){const option=el('option',level.label);option.value=String(level.zoom);resolution.append(option);}resolution.value=String(modisMaxZoom);
          resolution.onchange=()=>{modisMaxZoom=Number(resolution.value);drawLayer(l.id);save();};labelResolution.append(resolution);controls.append(labelResolution);
          controls.append(el('p','Producto de 250 m nominales. Valores de tesela en el ecuador; varían con la latitud. Los niveles medio y bajo usan la misma imagen con menor detalle. Ampliar más no añade detalle.','detail-note'));
        }
        if(l.id==='cctv'&&browserPanel)controls.append(browserPanel.root);
        if(isCamera(l.id))controls.append(coneControl(l.id));
        if(l.id==='kiwisdr'){
          const label=el('label','Mostrar receptores'),select=el('select');
          select.setAttribute('aria-label','Filtrar receptores KiwiSDR');
          for(const [value,text] of [['all','Todos'],['free','Con cupo'],['direct','Con cupo sin proxy KiwiSDR']]){
            select.add(new Option(text,value));
          }
          select.value=kiwiFilter;
          select.onchange=()=>{kiwiFilter=select.value;drawLayer(l.id);save();renderLayers();};
          label.append(select);controls.append(label,kiwiLegend());
          const data=payloads.get(l.id)?.data;
          if(data&&kiwiFilter!=='all'){
            const count=data.features.filter(f=>showKiwi(f.properties||{})).length;
            controls.append(el('p',count+(count===1?' receptor':' receptores')+' con cupo y acceso externo según el directorio. El audio se comprueba al conectar.','detail-note'));
          }
        }
        if(l.id==='aircraft'){
          const sourceLabel=el('label','Fuente de aeronaves'),source=el('select');source.setAttribute('aria-label','Fuente de aeronaves');source.disabled=pending.has(l.id);
          for(const [id,name] of [['adsb_fi','adsb.fi · sin API key'],['adsb_lol','adsb.lol · clave opcional']]){const option=el('option',name);option.value=id;source.append(option);}source.value=aircraftProvider;
          source.onchange=()=>{aircraftProvider=source.value;payloads.delete('aircraft');(map?.getSource('aircraft') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:[]});save();void loadLayer('aircraft');};sourceLabel.append(source);controls.append(sourceLabel);
          if(aircraftProvider==='adsb_fi'){const credit=el('p',undefined,'detail-note');credit.append(link('Datos adsb.fi','https://adsb.fi/'),document.createTextNode(' · sin clave · uso personal no comercial'));controls.append(credit);}
          const filterLabel=el('label','Mostrar aeronaves'),filter=el('select');filter.setAttribute('aria-label','Filtrar aeronaves');
          for(const [value,label] of [['all','Todas las recibidas'],['military','Marcadas militares'],['civil','No marcadas militares'],['helicopter','Helicópteros (categoría A7)']]){const option=el('option',label);option.value=value;filter.append(option);}filter.value=aircraftFilter;
          filter.onchange=()=>{aircraftFilter=filter.value;drawLayer(l.id);save();};filterLabel.append(filter);controls.append(filterLabel);
          const radiusLabel=el('label','Radio de consulta'),radius=el('select');radius.setAttribute('aria-label','Radio de consulta de aeronaves');
          for(const value of [25,100,250]){const option=el('option',`${value} millas náuticas`);option.value=String(value);radius.append(option);}radius.value=String(aircraftArea?.radius||250);radiusLabel.append(radius);controls.append(radiusLabel);
          const query=el('button','Consultar aeronaves en esta zona');query.disabled=pending.has(l.id);query.onclick=()=>{const center=map?.getCenter();if(center){aircraftArea={lat:center.lat,lon:center.lng,radius:Number(radius.value)};save();void loadLayer(l.id);}};controls.append(query);
          const payload=payloads.get(l.id);if(payload?.area)controls.append(el('p',`Zona obtenida: ${payload.area.lat.toFixed(1)}°, ${payload.area.lon.toFixed(1)}° · ${payload.area.radius_nm} mn`,'detail-note'));
          if(payload?.deferred)controls.append(el('p','Zona pendiente: se conserva la consulta anterior hasta habilitar una nueva.','detail-note'));
          if(payload?.quota)controls.append(el('p',`${aircraftProvider==='adsb_fi'?'Sin clave requerida':payload.quota.authenticated?'Clave configurada':'Sin clave'} · ${payload.quota.used}/${payload.quota.limit} consultas locales hoy · próxima: ${date(payload.quota.retry_at)}`,'detail-note'));
        }
        if(l.id==='vessels'){
          controls.append(el('p','AIS regional · Finlandia y Báltico · gratis sin clave. No cubre todos los mares.','detail-note'));
          const coverage=el('button','Ver cobertura AIS');coverage.onclick=()=>map?.fitBounds([[18,58],[32,66]],{padding:60});controls.append(coverage);
          const credit=el('p',undefined,'detail-note');credit.append(link('Fintraffic / digitraffic.fi','https://www.digitraffic.fi/en/marine-traffic/'),document.createTextNode(' · '),link('CC BY 4.0','https://creativecommons.org/licenses/by/4.0/'));controls.append(credit);
        }
        if(l.id==='gdelt'){
          const summary=payloads.get(l.id)?.summary;
          if(summary)controls.append(el('p',`${summary.article_count??0} noticias en el catálogo consultado · ${summary.located_count??0} con referencias geográficas`,'detail-note'));
          controls.append(el('p','Ubicaciones aproximadas. Una noticia puede mencionar varios lugares.','detail-note'));
          if(newsMapData){const reset=el('button','Restaurar mapa de noticias');reset.onclick=()=>{newsMapData=undefined;newsMapSignature='';newsMapArticles.clear();void loadLayer('gdelt');};controls.append(reset);}
        }
        if(['aircraft','vessels'].includes(l.id))controls.append(el('p','La línea discontinua indica una posición estimada. Los datos antiguos no se proyectan.','detail-note'));
        row.append(controls);
        if(l.error)row.append(el('p',l.error,'layer-error'));
      }
      return row;
  }
}
function toggle(id:string,on:boolean){if(on){selected.add(id);void loadLayer(id).then(()=>{const l=layers.find(l=>l.id===id);if(selected.has(id)&&l&&['tool','catalog','indicator'].includes(l.kind))showLayer(id);});}else{selected.delete(id);if(id==="cctv")closeBrowser();queryCentres.delete(id);setVisibility(id,false);closeSourceWindows(id);if(id==='gdelt'){closeSourceWindows('news');newsMapData=undefined;newsMapSignature='';newsMapArticles.clear();}closeDetails();}save();renderLayers();}
function setVisibility(id:string,visible:boolean){if(!map||!ready)return;if(id==='gdelt'&&map.getLayer('news-focus')&&!visible)map.setLayoutProperty('news-focus','visibility','none');if(!visible){mapStatus?.clearSource(id);if(id==='seamarks')mapStatus?.clearSource('seamarks-data');featurePreview?.clear(id);}for(const suffix of ['raster','relief','fill','line','clusters','points','health']){const name=id+'-'+suffix;if(map.getLayer(name))map.setLayoutProperty(name,'visibility',visible?'visible':'none');}if(isCamera(id))cameraVisibility(id,layers.find(l=>l.id===id)!.color,visible);}
function applyOpacity(l:Layer){if(!map)return;for(const [suffix,property] of [['relief','hillshade-exaggeration'],['raster','raster-opacity'],['fill','fill-opacity'],['line','line-opacity']] as const)if(map.getLayer(l.id+'-'+suffix))map.setPaintProperty(l.id+'-'+suffix,property,opacities[l.id]??(l.id==='night'?.35:l.id==='seamarks'?1:.65));}
async function loadLayer(id:string){
  if(id==='gdelt'&&newsMapData){drawLayer(id);nextPoll.set(id,Date.now()+900000);return;}
  if(pending.has(id))return;pending.add(id);renderLayers();
  try{
    if(id==='aircraft'&&!aircraftArea){const center=map?.getCenter();aircraftArea={lat:center?.lat??-34.6,lon:center?.lng??-58.4,radius:250};}
    const layer=layers.find(l=>l.id===id);
    if(layer?.area_query&&!queryCentres.has(id)){
      const centre=map?.getCenter();
      queryCentres.set(id,{lat:centre?.lat??-34.6,lon:centre?.lng??-58.4});
    }
    const area=queryCentres.get(id);
    const params=area?'?'+new URLSearchParams({lat:String(area.lat),lon:String(area.lon)}):id==='aircraft'&&aircraftArea?'?'+new URLSearchParams({provider:aircraftProvider,lat:String(aircraftArea.lat),lon:String(aircraftArea.lon),radius:String(aircraftArea.radius)}):'';
    const payload=await api<Payload>('/api/layers/'+id+(id==='cctv'?'?indexed=true':params));
    if(id==='wikidata'&&payloads.get(id)?.data)payload.data=payloads.get(id)!.data;
    if(layer?.area_query&&!payload.data&&map?.getSource(id)){
      (map.getSource(id) as GeoJSONSource).setData({type:'FeatureCollection',features:[]});
    }
    if(id==='cctv'&&payload.camera_index&&map&&selected.has(id)){
      closeBrowser();
      browserPanel=cameraBrowser(map,payload.camera_index,features=>{
        if(payloads.get(id)!==payload||!selected.has(id))return;
        payload.data={type:'FeatureCollection',features};drawLayer(id);
      },()=>void loadLayer(id),()=>toggle('countries',!selected.has('countries')));
    }
    payloads.set(id,payload);layers=layers.map(l=>l.id===id?payload.layer:l);nextPoll.set(id,Date.now()+payload.layer.interval*1000);drawLayer(id);
  }
  catch(e){const l=layers.find(l=>l.id===id);if(l){l.error=String(e);l.state='unavailable';}nextPoll.set(id,Date.now()+60000);}
  finally{pending.delete(id);renderLayers();}
}
function drawLayer(id:string){
  if(!map||!ready)return;const p=payloads.get(id);if(!p)return;const l=p.layer, visible=selected.has(id)?'visible':'none', source=id;
  featurePreview?.clear(id);
  const before=map.getStyle().layers?.find(x=>x.id!==BASEMAP_LAYER&&x.id!=='background')?.id;
  if(l.kind==='dem'&&p.raster){
    terrain(map,id,p.raster,visible,opacities[id]??.65,before);
  }else if(p.raster){
    const r=p.raster;
    const product=id==='modis'?modisProduct(r):undefined;
    if(id==='modis'){
      mapStatus?.clearSource(id);
      if(r.products&&!product){
        setVisibility(id,false);
        return;
      }
    }
    const tiles=(product?[product.tile]:r.tiles).map(url=>r.dated&&dates[id]?url.replace(/default\/\d{4}-\d{2}-\d{2}\//,`default/${dates[id]}/`):url);
    const maxzoom=id==='modis'?Math.min(modisMaxZoom,r.maxzoom):r.maxzoom;
    const styleLayers=map.getStyle().layers||[],rasterIndex=styleLayers.findIndex(layer=>layer.id===id+'-raster');
    const rasterBefore=rasterIndex>=0?styleLayers[rasterIndex+1]?.id:before;
    // The published Level9 matrix includes zooms 0–9. Cap the source rather
    // than inventing a different matrix/product for reduced resolutions.
    if(map.getSource(source)&&map.getSource(source)!.serialize().maxzoom!==maxzoom){map.removeLayer(id+'-raster');map.removeSource(source);}
    if(map.getSource(source))(map.getSource(source) as RasterTileSource).setTiles(tiles);
    else{map.addSource(source,{type:'raster',tiles,tileSize:r.size??256,minzoom:r.minzoom??0,maxzoom,scheme:r.scheme??'xyz',...(r.bounds?{bounds:r.bounds}:{}),attribution:r.attribution});map.addLayer({id:id+'-raster',type:'raster',source,layout:{visibility:visible},paint:{'raster-opacity':opacities[id]??(id==='seamarks'?1:.65)}},rasterBefore);}
    if(id==='seamarks'&&p.vector){
      bindSeamarks(map,p.vector,visible,
        feature=>featurePreview?.show(id,feature,l.color),
        ()=>featurePreview?.clear(id),
        props=>void showFeature(id,props));
    }
  }else if(p.data){
    let data=id==='aircraft'&&aircraftFilter!=='all'?{...p.data,features:p.data.features.filter(f=>aircraftFilter==='military'?f.properties?.military===true:aircraftFilter==='civil'?f.properties?.military===false:f.properties?.category==='A7')}:p.data;
    if(id==='kiwisdr'&&kiwiFilter!=='all')data={...data,features:data.features.filter(f=>showKiwi(f.properties||{}))};
    if(id==='gdelt')data=newsMapData||filterNews(data,newsTopicsOnly,newsTopics);
    if(['aircraft','vessels'].includes(id))data={...data,features:data.features.map(f=>{const stamp=Date.parse(f.properties?.observed_at),age=(Date.now()-stamp)/1000;return {...f,properties:{...f.properties,_old:l.stale||!Number.isFinite(stamp)||age> (id==='aircraft'?90:180)||age< -30}};})};
    if(map.getSource(source))(map.getSource(source) as GeoJSONSource).setData(data);
    else{
      const isPoints=l.kind==='points'||id==='wikidata';map.addSource(source,{type:'geojson',data,...(id==='kiwisdr'?{promoteId:'id'}:{}),...(l.credit?{attribution:l.credit}:{}),...(id==='vessels'?{attribution:'<a href="https://www.digitraffic.fi/en/marine-traffic/">Fintraffic / digitraffic.fi</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>'}:{}),...(isPoints&&!p.camera_index?{cluster:true,clusterRadius:45,clusterMaxZoom:10}:{})});
      if(isPoints){
        const icons=registerMarker(map,id,l.color,l.icon);
        const videoIcon=id==='cctv'?registerMarker(map,'cctv-video','#ffb44c',l.icon||id).point:icons.point;
        map.addLayer({id:id+'-clusters',source,type:'symbol',filter:['has','point_count'],layout:{visibility:visible,'icon-image':icons.cluster,'icon-allow-overlap':true,'icon-ignore-placement':true,'text-field':id==='gdelt'?['concat',['get','point_count_abbreviated'],data.features.some(f=>f.properties?.method)?' ubic.':' reg.']:['get','point_count_abbreviated'],'text-size':id==='gdelt'?11:12,'text-font':['Open Sans Bold'],'text-offset':[1.25,0],'text-allow-overlap':true,'text-ignore-placement':true,'text-optional':true},paint:{'text-color':'#ffffff','text-halo-color':'#0b1b29','text-halo-width':1}});
        map.addLayer({id:id+'-points',source,type:'symbol',filter:['!', ['has','point_count']],layout:{visibility:visible,'icon-image':id==='cctv'?['match',['get','media_mode'],['video','mjpeg','dual'],videoIcon,icons.point]:icons.point,'icon-allow-overlap':true,'icon-ignore-placement':true,'icon-size':id==='earthquakes'?['interpolate',['linear'],['coalesce',['get','magnitude'],1],0,.7,8,1.3]:1,'icon-rotate':['aircraft','vessels'].includes(id)?['to-number',['coalesce',['get','heading'],['get','course_deg']],0]:0,'icon-rotation-alignment':['aircraft','vessels'].includes(id)?'map':'viewport'},paint:{'icon-opacity':['case',['boolean',['get','_old'],false],.45,1]}});
        if(id==='kiwisdr')setupKiwiHealth(map);
        if(!pointHandlers.has(id)){pointHandlers.add(id);
        map.on('click',id+'-clusters',async e=>{const f=e.features?.[0];if(!f)return;try{const current=map!.getSource(source) as GeoJSONSource;if(id==='gdelt'){const leaves=await current.getClusterLeaves(Number(f.properties.cluster_id),5000,0);if(map!.getSource(source)===current&&selected.has(id))openNewsGroup(groupNews(leaves),leaves.length,readNews);return;}const z=id==='cctv'&&f.properties.cluster_id==null?Math.min(18,map!.getZoom()+2):await current.getClusterExpansionZoom(Number(f.properties.cluster_id));map!.easeTo({center:(f.geometry as GeoJSON.Point).coordinates as [number,number],zoom:z});}catch{}});
        map.on('click',id+'-points',e=>{const f=e.features?.[0];if(f){if(id==='cctv')void openCamera(f.properties);else if(id==='kiwisdr')void openReceiver(f.properties);else if(id==='gdelt'){const articles=groupNews(e.features||[]);if(articles.length>1)openNewsGroup(articles,e.features!.length,readNews);else readNews(articles[0]);}else void showFeature(id,{...f.properties,coordinates:f.geometry.type==='Point'?f.geometry.coordinates:undefined});}});
        map.on('mousemove',id+'-points',e=>{const f=e.features?.[0];if(f){if(isCamera(id))hoverCamera(id,f.properties);featurePreview?.show(id,f,l.color,!!payloads.get(id)?.layer.stale);}});
        map.on('mouseleave',id+'-points',()=>{if(isCamera(id))hoverCamera(id);featurePreview?.clear(id);});
        for(const suffix of ['clusters','points']){map.on('mouseenter',id+'-'+suffix,()=>{map!.getCanvas().style.cursor='pointer';});map.on('mouseleave',id+'-'+suffix,()=>{map!.getCanvas().style.cursor='';});}
        }
      }else if(l.kind==='line'){
        map.addLayer({id:id+'-line',source,type:'line',layout:{visibility:visible},
          paint:{'line-color':l.color,'line-width':2.5,'line-opacity':opacities[id]??.65}},before);
        map.on('click',id+'-line',e=>{if(e.features?.[0])void showFeature(id,e.features[0].properties);});
      }else{
        map.addLayer({id:id+'-fill',source,type:'fill',layout:{visibility:visible},paint:{'fill-color':id==='night'?'#010815':l.color,'fill-opacity':opacities[id]??(id==='night'?.35:.3)}},before);
        map.addLayer({id:id+'-line',source,type:'line',layout:{visibility:visible},paint:{'line-color':l.color,'line-width':1,'line-opacity':.6}},before);
        map.on('click',id+'-fill',e=>{if(e.features?.[0])void showFeature(id,e.features[0].properties);});
      }
    }
  }setVisibility(id,selected.has(id));
}

function table(c:HTMLElement,props:Props){const dl=el('dl',undefined,'data-table');for(const [key,value] of Object.entries(props)){if(value===undefined||value===null||value==='')continue;const d=el('div');d.append(el('dt',key),el('dd',String(value)));dl.append(d);}c.append(dl);}
function readNews(initial:Props){const props={...initial,...(newsMapArticles.get(String(initial.id))||{})};closeDetails();void openNews(props,()=>{
  if(props.news_catalog==='rss'){
    const {c}=panel('NOTICIA · '+String(props.publisher),String(props.title));
    table(c,{'Medio':props.publisher,'Publicación':date(props.published_at),'Temas orientativos':topicNames(props.topics).join(' · ')});
    c.append(el('p',props.summary,'detail-note'),link('Leer en el medio original',props.source_url),el('p','Noticia publicada en un feed RSS. Su agrupación y localización automáticas son orientativas.','muted'));
    for(const location of readArray(props.locations))c.append(el('p',`${location.name} · ${location.note||'Referencia geográfica aproximada'}`,'detail-note'));
    if(props.position_type)c.append(el('p',String(props.position_type),'detail-note'));
  }else void showFeature('gdelt',props);
  $('details').classList.add('news-details');$('close-details').focus({preventScroll:true});
});}
function openNewsTool(){
  openNewsTrends(newsTopics,newsTopicsOnly,readNews,{
    onFilters:(topics,restricted)=>{newsTopics=topics;newsTopicsOnly=restricted;save();},
    onMap:(data,articles)=>{
      newsMapArticles.clear();for(const article of articles)newsMapArticles.set(String(article.id),article);
      const signature=data.features.map(f=>String(f.id||f.properties?.id)+':'+JSON.stringify(f.geometry)).join('|');
      newsMapData=data;selected.add('gdelt');
      const layer=layers.find(item=>item.id==='gdelt');if(!layer)return;
      const metadata={...layer,count:data.features.length,state:data.features.length?'ready':'empty',error:undefined};layers=layers.map(item=>item.id==='gdelt'?metadata:item);
      payloads.set('gdelt',{...(payloads.get('gdelt')||{}),layer:metadata,data,summary:{article_count:articles.length,located_count:new Set(data.features.map(f=>f.properties?.id)).size}});
      if(signature!==newsMapSignature&&map){if(map.getSource('news-focus'))(map.getSource('news-focus') as GeoJSONSource).setData({type:'FeatureCollection',features:[]});for(const suffix of ['clusters','points'])if(map.getLayer('gdelt-'+suffix))map.removeLayer('gdelt-'+suffix);if(map.getSource('gdelt'))map.removeSource('gdelt');}
      newsMapSignature=signature;drawLayer('gdelt');save();renderLayers();
    },
    onLocate:article=>{
      const points=readArray(article.locations).filter(p=>Number.isFinite(p.lon)&&Number.isFinite(p.lat));if(!map||!points.length)return;
      const focus:GeoJSON.FeatureCollection={type:'FeatureCollection',features:points.map(p=>({type:'Feature',geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{name:p.name}}))};
      if(map.getSource('news-focus'))(map.getSource('news-focus') as GeoJSONSource).setData(focus);
      else{map.addSource('news-focus',{type:'geojson',data:focus});map.addLayer({id:'news-focus',type:'circle',source:'news-focus',paint:{'circle-radius':13,'circle-color':'#42d5b0','circle-opacity':.3,'circle-stroke-width':2,'circle-stroke-color':'#d6fff4'}});}
      map.setLayoutProperty('news-focus','visibility','visible');
      const bounds=new maplibregl.LngLatBounds();for(const p of points)bounds.extend([p.lon,p.lat]);
      map.fitBounds(bounds,{padding:{left:innerWidth>900?390:30,right:40,top:85,bottom:60},maxZoom:points.some(p=>p.precision==='city'||p.method==='gdelt_event')?9:4,duration:700});
      if(matchMedia('(max-width:700px)').matches){document.body.classList.add('menu-closed');$('menu-toggle').setAttribute('aria-expanded','false');map.resize();}
    },
  });
}
const intelligenceHost:IntelligenceHost={panel,current:token=>token===panelToken,table,focus:entity=>{
  const l=layers.find(l=>l.id==='wikidata');if(!l)return;
  selected.add('wikidata');payloads.set('wikidata',{...payloads.get('wikidata'),layer:l,data:entity.data});drawLayer('wikidata');
  const point=entity.data.features[0];if(point)map?.flyTo({center:point.geometry.coordinates,zoom:10});renderLayers();save();
}};
function showLayer(id:string){const l=layers.find(l=>l.id===id)!;const p=payloads.get(id);const {c}=panel('CAPA / '+l.group.toUpperCase(),l.name);c.append(el('p',l.coverage,'muted'));table(c,{'Fuente':l.source,'Estado':statusText(l),'Consulta exitosa':date(l.fetched_at),'Último intento':date(l.attempted_at),'Elementos':l.count??'No consultados','Actualización':l.local?'Copia local':l.id==='satellites'||l.id.startsWith('orbit_')?'Posiciones: 60 s · GP: 24 h':`${l.interval} segundos`});if(p?.note)c.append(el('p',p.note,'detail-note'));if(l.error)c.append(el('p',l.error,'layer-error'));c.append(link('Abrir fuente original',l.url));
  if(l.independent&&p?.data?.features.length){
    featureList(c,p.data,f=>{
      if(f.geometry.type==='Point')map?.flyTo({center:f.geometry.coordinates as [number,number],zoom:12});
      void showFeature(id,f.properties||{});
    });
  }
  renderIntelligence(id,p||{},c,intelligenceHost);
  if(p?.coverage){c.append(el('h3','Cobertura CCTV'));const t=el('table',undefined,'coverage');for(const country of p.coverage){const row=el('tr');row.append(el('td',country.name),el('td',country.count?`${country.count} medios publicados`:'Sin cobertura'));row.title=country.note;t.append(row);}c.append(t);}
  if(p?.diagnostics){const d=el('details'), summary=el('summary','Diagnóstico por proveedor');d.append(summary);for(const s of p.diagnostics)d.append(el('p',`${s.source}: ${s.count}${s.duplicates?' · '+s.duplicates+' medios repetidos unificados':''} · ${s.error||'Catálogo recibido'}`));c.append(d);}
}

const labels:Record<string,string>={registration:'Matrícula',classification:'Clasificación publicada',event_code:'Código CAMEO',actors:'Actores extraídos',event_date:'Fecha del evento según noticia',related_event_count:'Eventos vinculados a esta noticia',coordinate_precision_degrees:'Precisión de coordenadas (grados)',country:'País',category:'Categoría publicada',provider:'Proveedor',magnitude:'Magnitud',depth_km:'Profundidad (km)',altitude_ft:'Altitud (pies)',altitude_km:'Altitud (km)',speed_knots:'Velocidad (nudos)',speed:'Velocidad publicada',aircraft_type:'Tipo de aeronave',status:'Estado publicado',epoch:'Época orbital (UTC)',norad:'NORAD',position_type:'Tipo de posición',fuel:'Combustible',capacity_mw:'Potencia (MW)',catalog_version:'Versión del catálogo',users:'Usuarios según directorio',users_max:'Capacidad del receptor',availability:'Disponibilidad',location:'Ubicación',antenna:'Antena',bands:'Bandas',coordinate_source:'Procedencia de coordenadas',catalog_record_date:'Fecha del registro de catálogo (no captura)',cached_at:'Datos conservados desde',severity:'Severidad',description:'Descripción',expires:'Vencimiento'};
async function showFeature(id:string,initial:Props){
  const l=layers.find(l=>l.id===id)!;const {c,token}=panel(l.name.toUpperCase(),initial.name||l.name);let p=initial;
  try{
    if(id==='cctv'&&!p.media_url)p=await api<Props>('/api/cameras/'+encodeURIComponent(p.id));
    if(id==='kiwisdr'&&!p.receiver_url)p=await api<Props>('/api/receivers/'+encodeURIComponent(p.id));
    if(token!==panelToken)return;
    c.append(el('p',l.source,'muted'));
    if(id==='seamarks'){
      c.append(el('p','Datos cartográficos de referencia. No usar para navegar.','detail-note'));
      table(c,seamarkFields(p));
      const raw=el('details');
      raw.append(el('summary','Atributos originales'));
      table(raw,p.attributes);
      c.append(raw,link('Ver en OpenStreetMap','https://www.openstreetmap.org/#map=17/'+p.coordinates[1]+'/'+p.coordinates[0]));
      return;
    }
    const facts=featureFacts(id,p);if(facts.length){const summary=el('section',undefined,'feature-summary');for(const fact of facts)summary.append(el('p',fact));c.append(summary);}
    if(['aircraft','vessels'].includes(id)&&Array.isArray(p.coordinates)){
      const projection=motionProjection(id,p.coordinates,p);c.append(el('p',l.stale?'Sin proyección: datos anteriores de la fuente.':projection.note,'detail-note'));
      if(projection.lines.length&&!l.stale){const button=el('button','Mostrar proyección en el mapa');button.onclick=()=>{closeDetails();featurePreview?.show(id,{type:'Feature',geometry:{type:'Point',coordinates:p.coordinates},properties:p},l.color,l.stale);};c.append(button);}
    }
    if(l.independent){
      const editor=isCamera(id)?cameraEditor(id,p,detailController.signal):undefined;
      photoPanel(c,id,p,editor?.view);
      if(editor)c.append(editor.form);
      if(id.startsWith('radio_')&&safeUrl(p.listen_url))c.append(link('Escuchar en el reproductor externo',p.listen_url));
    }
    if(id==='gdelt')void relatedNews(c,String(p.id),intelligenceHost,token);
    if(id==='gdelt'){
      c.append(el('h3','Clasificación temática orientativa'));
      const names=topicNames(p.topics);c.append(el('p',names.length?names.join(' · '):'Sin coincidencia con los temas disponibles','detail-note'));
      for(const evidence of readArray(p.topic_evidence))if(typeof evidence?.reason==='string')c.append(el('p',`${evidence.label}: ${evidence.reason}`,'detail-note'));
      c.append(el('p','Indicios de metadatos y enlace, sin verificación del artículo completo.','muted'));
    }
    if(id==='ioda'){
      let signals=p.signals;try{if(typeof signals==='string')signals=JSON.parse(signals);}catch{signals=[];}
      for(const signal of signals||[])c.append(el('p',`${signal.source} · ${signal.level} · caída de señal: ${signal.drop_percent===null?'sin referencia':signal.drop_percent+' %'} · ${date(signal.observed_at)}`,'detail-note'));
    }
    if(id==='wikidata'){const b=el('button','Ver relaciones de esta entidad','primary');b.onclick=()=>void openEntity(String(p.id),intelligenceHost);c.append(b);}
    else{const b=el('button','Buscar entidad relacionada en Wikidata');b.onclick=()=>{const layer=layers.find(l=>l.id==='wikidata');if(layer){selected.add('wikidata');void loadLayer('wikidata').then(()=>{showLayer('wikidata');const input=$('detail-content').querySelector<HTMLInputElement>('input[type=search]');if(input){input.value=String(p.name||'').slice(0,120);input.focus();}});}};c.append(b);}
    if(p.source_url)c.append(link('Abrir fuente original',p.source_url));
    if(p.catalog_url)c.append(link('Ver catálogo '+p.catalog,p.catalog_url));
    const fields:Props={'Fecha del dato':date(p.observed_at),'Consulta de la capa':date(l.fetched_at)};
    if(p.observed_at)fields['Antigüedad del dato']=ageText(p.observed_at);
    for(const [key,label] of Object.entries({mmsi:'MMSI',imo:'IMO',call_sign:'Indicativo',destination:'Destino declarado',vessel_type:'Tipo AIS publicado',nav_status:'Navegación publicada',course_deg:'Rumbo sobre el suelo (grados)',heading:'Orientación publicada (grados)',position_accuracy:'Precisión según AIS',metadata_at:'Fecha de metadatos del buque'}))if(p[key]!==undefined&&p[key]!==null)fields[label]=key==='metadata_at'?date(p[key]):p[key];
    if(id==='cctv')fields['Fecha de captura']='No publicada; la hora de consulta no indica cuándo se tomó la imagen';
    if(p.attribution)fields['Atribución']=p.attribution;
    if(p.catalog_attribution)fields['Atribución del catálogo']=p.catalog_attribution;
    if(p.license)fields['Licencia del catálogo']=p.license;
    if(p.last_verified)fields['Última verificación según catálogo (no captura)']=date(p.last_verified);
    if(p.resolution)fields['Resolución según catálogo']=p.resolution;
    if(p.coordinates_quality)fields['Precisión según catálogo']=p.coordinates_quality;
    if(p.country_label&&p.country==='ZZ')fields['País o región según catálogo']=p.country_label;
    for(const [key,label] of Object.entries(labels))if(p[key]!==undefined&&p[key]!==null)fields[label]=key==='epoch'||key==='cached_at'?date(p[key]):p[key];
    if(l.independent){
      for(const [k,label] of Object.entries(extraLabels))if(p[k]!=null)fields[label]=p[k];
      if(p.event_date)delete fields['Fecha del evento según noticia'];
    }
    if(p.approximate===true||p.approximate==='true')fields['Precisión']='Posición aproximada de referencia';table(c,fields);
  }catch(e){if(token===panelToken)c.append(el('p',String(e),'layer-error'));}
}
function initMap(){
  const view=stored.view, center=Array.isArray(view?.center)&&view.center.length===2&&view.center.every((n:unknown)=>typeof n==='number'&&Number.isFinite(n))?view.center:[-50,-25];
  const base=getBasemap(basemapId);
  $('basemap-name').textContent=base.name;
  try{map=new maplibregl.Map({container:'map',center,zoom:typeof view?.zoom==='number'?Math.max(0,Math.min(18,view.zoom)):2,minZoom:0,maxZoom:18,renderWorldCopies:false,style:{version:8,glyphs:'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf',sources:{[basemapSource(base.id)]:base.source},layers:[{id:'background',type:'background',paint:{'background-color':'#0a1722'}},{id:BASEMAP_LAYER,type:'raster',source:basemapSource(base.id)}]}});
    map.addControl(new maplibregl.NavigationControl(),'top-right');map.addControl(new maplibregl.ScaleControl({unit:'metric'}),'bottom-left');
    featurePreview=setupFeaturePreview(map);setupCones(map);
    map.on('load',()=>{ready=true;for(const id of payloads.keys())drawLayer(id);});map.on('moveend',save);map.on('mousemove',e=>{$('coordinates').textContent=`${e.lngLat.lat.toFixed(3)}°, ${e.lngLat.lng.toFixed(3)}° · WGS84`;});
    const basemaps=setupBasemaps(map,$<HTMLSelectElement>('basemap-select'),$('basemap-status'),basemapId,(id,previousSource)=>{basemapId=id;$('basemap-name').textContent=getBasemap(id).name;mapStatus?.clearSource(previousSource);save();});
    mapStatus=trackMapStatus(map,$('map-message'),id=>id==='seamarks-data'?'Metadatos de señalización marítima':basemapLabel(id)||layers.find(layer=>layer.id===id)?.name||'Mapa',basemaps.handleFailure);
  }catch(e){$('map-message').hidden=false;$('map-message').textContent='El mapa necesita WebGL. '+String(e);}
}
$('layer-search').oninput=renderLayers;$('clear-layers').onclick=()=>{for(const id of selected)setVisibility(id,false);closeBrowser();selected.clear();queryCentres.clear();newsMapData=undefined;newsMapSignature='';newsMapArticles.clear();closeSourceWindows();closeDetails();save();renderLayers();};$('close-details').onclick=closeDetails;
$('news-trends-button').onclick=openNewsTool;
$('world-view').onclick=()=>map?.fitBounds([[-180,-70],[180,75]],{padding:40});$('south-view').onclick=()=>map?.fitBounds([[-81,-56],[-34,13]],{padding:40});
$('menu-toggle').onclick=()=>{document.body.classList.toggle('menu-closed');$('menu-toggle').setAttribute('aria-expanded',String(!document.body.classList.contains('menu-closed')));setTimeout(()=>map?.resize(),0);};if(matchMedia('(max-width:700px)').matches){document.body.classList.add('menu-closed');$('menu-toggle').setAttribute('aria-expanded','false');}
$('about-button').onclick=()=>$<HTMLDialogElement>('about').showModal();
$('close-about').onclick=()=>$<HTMLDialogElement>('about').close();
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||document.querySelector('dialog:modal'))return;
  if(closeTopDecoder())return;
  if(!$('details').hidden)closeDetails();
  else if(!closeTopSourceWindow())closeDetails();
});
function clock(){$('clock').textContent=new Date().toLocaleTimeString('es-AR',{timeZone:'UTC',hourCycle:'h23'})+' UTC';}clock();setInterval(clock,1000);
initMap();
async function loadCatalog(){
  const list=$('layer-list');
  const controls=['layer-search','clear-layers','news-trends-button'].map(id=> $<HTMLInputElement|HTMLButtonElement>(id));
  for(const control of controls)control.disabled=true;
  list.replaceChildren(el('p','Cargando catálogo…','muted'));
  try{
    const result=await api<{layers:Layer[]}>('/api/layers');
    if(!Array.isArray(result.layers)||!result.layers.length)throw Error('Catálogo vacío.');
    layers=result.layers;
    for(const id of selected)if(!layers.some(l=>l.id===id))selected.delete(id);
    renderLayers();
  }catch(error){
    layers=[];
    const retry=el('button','Reintentar');
    retry.onclick=()=>void loadCatalog();
    $('active-status').textContent='Catálogo no disponible';
    list.replaceChildren(el('p','Error al cargar el catálogo. '+(error instanceof Error?error.message:''),'layer-error'),retry);
    return;
  }
  for(const control of controls)control.disabled=false;
  for(const id of selected)void loadLayer(id);
}
void loadCatalog();
setInterval(()=>{if(!layers.length||document.hidden)return;for(const id of selected)if(Date.now()>=(nextPoll.get(id)||0))void loadLayer(id);},5000);
window.addEventListener('pagehide',()=>{panelToken++;closeSourceWindows();});
// These controls are visible in the server HTML before the map module loads.
$<HTMLButtonElement>('menu-toggle').disabled=false;
$<HTMLButtonElement>('about-button').disabled=false;
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
