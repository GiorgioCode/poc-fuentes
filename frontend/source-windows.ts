import {cameraZoom} from './camera-zoom';
import {cameraEditor} from './camera-cones';
import {position,draggable} from './drag-window';
import Hls from 'hls.js';
import {mountKiwi} from './kiwi';
import {addNewsTranslation,translatedPageUrl} from './news-translation';

type Props = Record<string, any>;
type SourceWindow = {node:HTMLElement;close:()=>void;raise:()=>void};
const windows = new Map<string,SourceWindow>();
let sequence=0, front=20;

function el<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string,className?:string){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function safeUrl(value:unknown){try{const url=new URL(String(value));return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}}
function sourceLink(label:string,url:unknown){const a=el('a',label,'external-link');a.href=safeUrl(url)||'#';a.target='_blank';a.rel='noopener noreferrer';return a;}
function receiverWidth(){
  const sidebar=innerWidth>=1320&&!document.body.classList.contains('menu-closed')?360:0;
  return Math.min(1120,innerWidth-sidebar-24)+'px';
}
function fitMedia(slot:HTMLElement,width:number,height:number){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return;
  const node=slot.closest<HTMLElement>('.source-window');if(!node)return;
  const ratio=width/height;node.style.setProperty('--camera-aspect',String(ratio));node.dataset.orientation=ratio<1?'portrait':ratio>2?'wide':'landscape';
  const preferred=ratio<1?360:ratio>2?640:560;
  node.style.width=Math.min(preferred,Math.max(240,(innerHeight-190)*ratio),innerWidth-24)+'px';
  position(node,node.offsetLeft,node.offsetTop);
}
function fitNews(node:HTMLElement){
  const reserved=node.dataset.newsDetails==='true'&&innerWidth>1000?399:24;
  node.style.width=Math.min(900,innerWidth-reserved)+'px';
  const left=Math.min(node.offsetLeft,innerWidth-reserved-node.offsetWidth+8);
  position(node,left,node.offsetTop);
}

export function closeSourceWindows(layer?:string){for(const source of [...windows.values()])if(!layer||source.node.dataset.sourceLayer===layer)source.close();}
export function closeTopSourceWindow(){const camera=[...windows.values()].sort((a,b)=>Number(b.node.style.zIndex)-Number(a.node.style.zIndex))[0];if(!camera)return false;camera.close();return true;}
window.addEventListener('resize',()=>{for(const {node} of windows.values()){
  const slot=node.querySelector<HTMLElement>('.media-slot'),image=node.querySelector('img'),video=node.querySelector('video');
  if(node.dataset.mediaType==='receiver')node.style.width=receiverWidth();
  else if(['news','news-trends'].includes(node.dataset.mediaType||''))fitNews(node);
  else if(slot&&image?.naturalWidth)fitMedia(slot,image.naturalWidth,image.naturalHeight);
  else if(slot&&video?.videoWidth)fitMedia(slot,video.videoWidth,video.videoHeight);
  position(node,node.offsetLeft,node.offsetTop);
}});

export function openCamera(initial:Props){return openSource(initial,'cctv');}
export function openReceiver(initial:Props){return openSource(initial,'kiwisdr');}
export function openNews(initial:Props,onMoreInfo:()=>void){return openSource(initial,initial.news_catalog==='rss'?'news':'gdelt',onMoreInfo);}
export function openNewsGroup(articles:Props[],records:number,onSelect:(article:Props)=>void){return openSource({id:'group-'+(++sequence),news_items:articles,group_records:records},'gdelt',undefined,onSelect);}
export function openNewsWorkspace(render:(content:HTMLElement,signal:AbortSignal)=>void){return openSource({id:'trends',render_workspace:render},'news');}

async function openSource(initial:Props,layer:'cctv'|'kiwisdr'|'gdelt'|'news',onMoreInfo?:()=>void,onSelect?:(article:Props)=>void){
  const id=String(initial.id),key=layer+':'+id,isReceiver=layer==='kiwisdr',isNews=layer==='gdelt'||layer==='news',label=isNews?'noticia':isReceiver?'receptor':'cámara',existing=windows.get(key);
  if(existing){existing.raise();existing.node.focus({preventScroll:true});return;}
  const node=el('section',undefined,'source-window'),header=el('header',undefined,'source-window-header');
  const isGroup=Array.isArray(initial.news_items);
  const title=el('h2',initial.render_workspace?'Información y noticias':isGroup?'Noticias del grupo':isNews?'Noticia':String(initial.name||'Cámara pública')),titleId='source-title-'+(++sequence);
  title.id=titleId;node.setAttribute('role','dialog');node.setAttribute('aria-modal','false');node.setAttribute('aria-labelledby',titleId);node.dataset.sourceId=id;node.dataset.sourceLayer=layer;node.tabIndex=-1;
  header.tabIndex=0;header.setAttribute('aria-label','Mover ventana de '+label+' con las flechas o arrastrar');
  const actions=el('div',undefined,'source-window-actions'),info=el('button',isNews?'Más información':'INFO'),close=el('button','×','icon-button');
  info.disabled=true;close.setAttribute('aria-label','Cerrar '+label);
  actions.append(info,close);header.append(title,actions);
  const content=el('div',undefined,'source-window-content'),loading=el('p',isReceiver?'Conectando con el receptor…':'Conectando con la cámara…','muted');content.append(loading);node.append(header,content);
  const cleanup:(()=>void)[]=[],controller=new AbortController();
  const raise=()=>{node.style.zIndex=String(++front);};
  const stop=()=>{cleanup.splice(0).forEach(fn=>fn());};
  const destroy=()=>{controller.abort();stop();node.remove();windows.delete(key);};
  windows.set(key,{node,close:destroy,raise});
  close.onclick=destroy;node.addEventListener('pointerdown',raise);node.addEventListener('focusin',raise);
  draggable(node,header,raise);
  document.body.append(node);raise();const stagger=(windows.size-1)%8*28;
  position(node,(innerWidth>900?Math.min(380,innerWidth-node.offsetWidth-24):12)+stagger,96+stagger);node.focus({preventScroll:true});
  const editor=layer==='cctv'?cameraEditor(layer,initial,controller.signal):undefined;
  if(isNews){
    if(initial.render_workspace){info.hidden=true;close.setAttribute('aria-label','Cerrar tendencias');node.dataset.mediaType='news-trends';content.replaceChildren();fitNews(node);initial.render_workspace(content,controller.signal);return;}
    if(isGroup){
      info.hidden=true;close.setAttribute('aria-label','Cerrar listado de noticias');node.dataset.mediaType='news-list';node.style.width=Math.min(480,innerWidth-24)+'px';position(node,12,96);
      content.replaceChildren(el('p',`${initial.news_items.length} ${initial.news_items.length===1?'noticia distinta':'noticias distintas'} · ${initial.group_records} ${initial.news_items.some((item:Props)=>item.news_catalog==='rss'||item.method)?'referencias geográficas':'registros de eventos GDELT'}`,'detail-note'));
      const list=el('div',undefined,'news-group-list');
      for(const article of initial.news_items){
        const button=el('button',undefined,'news-group-item');let publisher='Noticia publicada',path='';
        try{const url=new URL(article.source_url);publisher=url.hostname;path=decodeURIComponent(url.pathname).replace(/[-_/]+/g,' ').trim().slice(0,180);}catch{}
        button.append(el('strong',String(article.publisher||publisher)),el('span',String(article.title||path||article.name||'Noticia publicada')),el('small',`${article.group_event_count} registros en este grupo · Leer noticia`));button.onclick=()=>onSelect?.(article);list.append(button);
      }content.append(list);return;
    }
    content.replaceChildren();void renderNews(content,initial,cleanup,controller.signal);fitNews(node);
    info.disabled=false;info.setAttribute('aria-controls','details');
    info.onclick=()=>{onMoreInfo?.();node.dataset.newsDetails='true';fitNews(node);};
    return;
  }
  try{
    const response=await fetch((isReceiver?'/api/receivers/':'/api/cameras/')+encodeURIComponent(id),{signal:controller.signal});
    if(!response.ok)throw Error('No se pudo consultar el '+(isReceiver?'receptor':'medio')+' ('+response.status+').');
    const props:Props=await response.json();if(controller.signal.aborted)return;
    title.textContent=String(props.name||initial.name||(isReceiver?'Receptor KiwiSDR':'Cámara pública'));
    content.replaceChildren();if(isReceiver)renderReceiver(content,{...props,preset:initial.preset},cleanup);else renderMedia(content,props,cleanup,stop);
    if(props.attribution)content.append(el('p',String(props.attribution),'camera-credit'));
    if(props.catalog_attribution)content.append(el('p',String(props.catalog_attribution),'camera-credit'));
    content.append(sourceLink('Abrir fuente original',props.source_url||props.receiver_url||props.media_url));
    const details=sourceInfo(props,isReceiver);if(editor)details.querySelector('h3')?.after(editor.form);details.id=titleId+'-info';details.hidden=true;content.append(details);
    info.disabled=false;info.setAttribute('aria-controls',details.id);info.setAttribute('aria-expanded','false');
    info.onclick=()=>{details.hidden=!details.hidden;info.setAttribute('aria-expanded',String(!details.hidden));if(!details.hidden)details.scrollIntoView({block:'nearest'});};
  }catch(error){if(editor)content.append(editor.form);if(!controller.signal.aborted)loading.textContent=error instanceof Error?error.message:String(error);}
}

async function renderNews(content:HTMLElement,props:Props,cleanup:(()=>void)[],signal:AbortSignal){
  const node=content.closest<HTMLElement>('.source-window')!;node.dataset.mediaType='news';
  const url=safeUrl(props.source_url);
  if(!url){content.append(el('p','Este acontecimiento no publica un enlace válido a la noticia.','muted'));return;}
  const slot=el('div',undefined,'media-slot'),status=el('p','Cargando noticia…','muted');
  slot.append(status);content.append(slot,sourceLink('Leer noticia en el sitio original',url));
  try{
    const articlePath=(props.news_catalog==='rss'?'/api/news/articles/':'/api/gdelt/')+encodeURIComponent(props.id);
    const response=await fetch(articlePath+'/article',{signal});
    if(!response.ok)throw Error('Noticia no disponible');
    const article=await response.json();if(signal.aborted)return;
    if(article.available&&article.title&&Array.isArray(article.paragraphs)&&article.paragraphs.length){
      addNewsTranslation(content,slot,articlePath,article,url,signal,cleanup);
      if(article.reader_mode==='summary')content.append(el('p',article.note,'detail-note'));
      return;
    }
  }catch{if(signal.aborted)return;}
  slot.replaceChildren();content.append(el('p','El texto no está disponible. Si el medio impide mostrar su página aquí, abrila en el sitio original.','muted'));
  content.append(sourceLink('Traducir página original',translatedPageUrl(url)));
  const frame=el('iframe');
  frame.title='Noticia original';frame.referrerPolicy='strict-origin-when-cross-origin';
  frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');
  frame.src=url;slot.append(frame);
  cleanup.push(()=>{frame.src='about:blank';frame.remove();});
}

function sourceInfo(props:Props,isReceiver:boolean){
  const section=el('section',undefined,'source-info'),table=el('dl',undefined,'data-table');section.append(el('h3',isReceiver?'Información del receptor':'Información de la cámara'),table);
  const labels:Record<string,string>={route:'Ruta',direction:'Dirección vial',latitude:'Latitud',longitude:'Longitud',media_format:'Formato',country:'País',country_label:'País o región publicado',location:'Ubicación',category:'Categoría',provider:'Proveedor',catalog:'Catálogo',source_record_id:'Identificador original',availability:'Disponibilidad',attribution:'Atribución',catalog_attribution:'Atribución del catálogo',license:'Licencia del catálogo',coordinate_source:'Procedencia de coordenadas',coordinates_quality:'Precisión según catálogo',resolution:'Resolución según catálogo',status:'Estado según catálogo',antenna:'Antena',bands:'Bandas',users:'Usuarios según directorio',users_max:'Capacidad del receptor'};
  const fields:Props={};for(const [key,label] of Object.entries(labels))if(props[key]!==undefined&&props[key]!==null&&props[key]!=='')fields[label]=props[key];
  const date=(value:unknown)=>{const date=new Date(String(value));return Number.isNaN(date.valueOf())?'No publicada':date.toLocaleString('es-AR',{timeZoneName:'short'});};
  if(!isReceiver)fields['Fecha de captura']='No publicada; la hora de consulta no indica cuándo se tomó la imagen';
  if(!isReceiver&&props.refresh_seconds&&props.media_type==='image'&&props.media_format!=='mjpeg')fields['Actualización']=props.refresh_seconds+' s';
  if(!isReceiver&&props.video_url)fields['Alternativas']='Video e imagen';
  if(props.last_verified)fields['Última verificación según catálogo (no captura)']=date(props.last_verified);
  if(props.catalog_record_date)fields['Fecha del registro de catálogo (no captura)']=props.catalog_record_date;
  if(props.cached_at)fields['Datos conservados desde']=date(props.cached_at);
  if(props.approximate===true||props.approximate==='true')fields['Precisión']='Posición aproximada de referencia';
  for(const [label,value] of Object.entries(fields)){const row=el('div');row.append(el('dt',label),el('dd',String(value)));table.append(row);}
  if(props.catalog_url)section.append(sourceLink('Ver catálogo '+props.catalog,props.catalog_url));return section;
}

function renderReceiver(content:HTMLElement,props:Props,cleanup:(()=>void)[]){
  const node=content.closest<HTMLElement>('.source-window')!;node.dataset.mediaType='receiver';
  node.style.width=receiverWidth();position(node,node.offsetLeft,node.offsetTop);
  const url=safeUrl(props.receiver_url);
  if(!url){content.append(el('p','El receptor no publica un sintonizador válido.','muted'));return;}
  cleanup.push(mountKiwi(content,String(props.id),String(props.name||'KiwiSDR'),String(props.ext_api)==='0',openReceiver,url,props.preset));
}

function renderMedia(content:HTMLElement,props:Props,cleanup:(()=>void)[],stop:()=>void){
  const url=safeUrl(props.media_url),slot=el('div',undefined,'media-slot'),note=el('p','Conectando…','muted');content.append(slot);slot.append(note);
  const node=content.closest<HTMLElement>('.source-window')!;node.dataset.mediaType=String(props.media_type);node.dataset.mediaFormat=String(props.media_format||props.media_type);
  if(!url){note.textContent='La cámara no publica un medio válido.';return;}
  if(props.media_type==='external'){
    note.textContent='Cámara disponible en el sitio del proveedor.';slot.append(sourceLink('Abrir cámara',url));return;
  }
  const resolution=/^(\d+)\s*[x×]\s*(\d+)$/i.exec(String(props.resolution||''));
  fitMedia(slot,resolution?Number(resolution[1]):props.media_type==='image'?4:16,resolution?Number(resolution[2]):props.media_type==='image'?3:9);
  const switchMedia=(next:Props)=>{
    stop();slot.remove();renderMedia(content,next,cleanup,stop);
    content.prepend(content.lastElementChild!);
  };
  if(props.media_type==='image'){
    const video=safeUrl(props.video_url);
    if(video&&!props.still){
      const back=()=>switchMedia({...props,still:true,videoFailed:true});
      playVideo(slot,video,new URL(video).pathname.toLowerCase().endsWith('.mp4')?'mp4':'hls',cleanup,back);
      const still=el('button','Ver imagen');still.onclick=()=>switchMedia({...props,still:true});slot.append(still);
      return;
    }
    const img=el('img');img.alt=String(props.name||'Cámara pública');img.referrerPolicy='no-referrer';slot.prepend(img);
    const bar=cameraZoom(img,cleanup);
    const mjpeg=props.media_format==='mjpeg',proxy=props.media_format==='txdot-json'||!mjpeg&&['etraffic.dgt.es','informo.madrid.es','cwwp2.dot.ca.gov'].includes(new URL(url).hostname);
    const refresh=()=>{if(props.temporary_image&&img.hasAttribute('src')){
      void fetch('/api/cameras/'+encodeURIComponent(props.id)).then(r=>r.ok?r.json():null).then(data=>{
        if(img.isConnected&&safeUrl(data?.media_url))img.src=data.media_url;
      }).catch(()=>{});return;
    }const target=proxy?`/api/cameras/${encodeURIComponent(props.id)}/image`:url;if(mjpeg||props.temporary_image)img.src=target;else{const imageUrl=new URL(target,location.href);imageUrl.searchParams.set('consulta',String(Date.now()));img.src=imageUrl.href;}};
    img.onload=()=>{fitMedia(slot,img.naturalWidth,img.naturalHeight);note.textContent=(props.videoFailed?'Video no disponible · ':'')+(mjpeg?'Flujo MJPEG recibido':'Imagen recibida')+' · consulta '+new Date().toLocaleTimeString('es-AR')+' · captura no publicada';};
    img.onerror=()=>{note.textContent='No se pudo recibir la imagen.';};refresh();
    const once=el('button','↻');once.title='Actualizar imagen';once.setAttribute('aria-label',once.title);once.onclick=refresh;bar.append(once);
    const interval=mjpeg?undefined:setInterval(()=>{if(!document.hidden)refresh();},Math.max(30,Number(props.refresh_seconds)||90)*1000);
    cleanup.push(()=>{if(interval!==undefined)clearInterval(interval);img.onload=null;img.onerror=null;img.removeAttribute('src');img.remove();});
    if(video){const button=el('button','Cambiar a video');button.onclick=()=>switchMedia({...props,still:false,videoFailed:false});slot.append(button);}
  }else if(props.media_type==='embed'){
    const frame=el('iframe');frame.title=String(props.name||'Cámara pública');frame.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-popups allow-presentation');frame.referrerPolicy=new URL(url).hostname==='www.youtube.com'?'strict-origin-when-cross-origin':'no-referrer';
    const target=new URL(url);if(['www.youtube.com','www.youtube-nocookie.com'].includes(target.hostname)){target.searchParams.set('autoplay','1');target.searchParams.set('mute','1');}
    slot.prepend(frame);cameraZoom(frame,cleanup);frame.src=target.href;note.remove();
    cleanup.push(()=>{frame.src='about:blank';frame.remove();});
  }else playVideo(slot,url,props.media_format,cleanup);
}

function playVideo(slot:HTMLElement,url:string,format:string|undefined,cleanup:(()=>void)[],fallback?:()=>void){
  slot.querySelector('p')?.remove();
  const video=el('video'),note=el('p','Conectando al video…','muted');video.controls=true;video.playsInline=true;video.muted=true;video.autoplay=true;slot.append(video,note);
  cameraZoom(video,cleanup);
  let hls:Hls|undefined,closed=false;
  const failed=()=>{if(closed)return;if(fallback){fallback();return;}note.textContent='Video no disponible.';hls?.stopLoad();};
  const timer=fallback?setTimeout(failed,15000):undefined;
  const start=()=>{void video.play().catch(()=>{if(!closed)note.textContent='Reproducción automática bloqueada.';});};
  video.onloadedmetadata=()=>fitMedia(slot,video.videoWidth,video.videoHeight);
  video.onplaying=()=>{clearTimeout(timer);note.textContent='Video recibido · sonido desactivado al abrir';};video.onerror=failed;
  if((format==='hls'||new URL(url).pathname.toLowerCase().endsWith('.m3u8'))&&Hls.isSupported()){
    hls=new Hls();hls.on(Hls.Events.MEDIA_ATTACHED,()=>hls?.loadSource(url));hls.on(Hls.Events.MANIFEST_PARSED,start);
    hls.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal)failed();});hls.attachMedia(video);
  }else{video.src=url;start();}
  cleanup.push(()=>{closed=true;clearTimeout(timer);video.onplaying=null;video.onerror=null;video.onloadedmetadata=null;video.pause();hls?.destroy();video.removeAttribute('src');video.load();video.remove();});
}
