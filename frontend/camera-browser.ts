import type {Map as GLMap} from 'maplibre-gl';
import type {IndexInfo,Row} from './camera-worker';
import {openCamera} from './source-windows';

export function cameraBrowser(map:GLMap,index:IndexInfo,draw:(features:GeoJSON.Feature[])=>void,reload:()=>void,borders:()=>void){
  const worker=new Worker(new URL('./camera-worker.ts',import.meta.url),{type:'module'});
  const root=document.createElement('div');
  root.className='camera-browser';
  function add<K extends keyof HTMLElementTagNameMap>(tag:K,label=''){
    const node=document.createElement(tag);
    if(label)node.setAttribute('aria-label',label);
    root.append(node);return node;
  }
  function button(label:string,action:()=>void){
    const node=add('button');node.textContent=label;node.onclick=action;return node;
  }
  const stamp=add('small'),status=add('small');
  stamp.textContent='Argus · '+new Date(index.generated).toLocaleDateString('es-AR');
  status.textContent='Cargando cámaras…';
  const search=add('input','Buscar cámara');search.type='search';search.placeholder='Nombre, ciudad, ruta o ID';
  const country=add('select','Agregar país'),chips=add('div'),codes=new Set<string>();
  const names=new Intl.DisplayNames(['es'],{type:'region'});
  function countryName(code:string){try{return names.of(code)||code;}catch{return code;}}
  const category=add('select','Sector'),provider=add('select','Proveedor'),mode=add('select','Tipo de medio');
  for(const [id,name] of Object.entries({'':'Todos los medios',video:'Video',dual:'Video e imagen',image:'Imagen',mjpeg:'MJPEG',embed:'Reproductor externo',external:'Solo enlace'}))mode.add(new Option(name,id));
  const legend=add('small');legend.textContent='Naranja · Video o MJPEG / Verde · Otros medios';
  const summary=add('small'),results=add('select','Resultados de cámaras');
  let offset=0,timer:number|undefined,choices:Row[]=[],rotating=false,animation=0;
  const prev=button('Anterior',()=>{offset-=30;query();});
  const next=button('Siguiente',()=>{offset+=30;query();});
  const random=button('Cámara al azar',()=>worker.postMessage({random:true}));
  prev.disabled=next.disabled=random.disabled=true;
  button('Limpiar filtros',()=>{codes.clear();chips.replaceChildren();search.value=category.value=provider.value=mode.value='';reset();});
  const globe=button('Globo 3D',()=>{
    stop();
    const enable=map.getProjection()?.type!=='globe';
    map.setProjection({type:enable?'globe':'mercator'});
    globe.textContent=enable?'Mapa 2D':'Globo 3D';spin.disabled=!enable;
    if(enable)map.easeTo({zoom:1.5});
  });
  function stop(){cancelAnimationFrame(animation);rotating=false;spin.textContent='Girar';}
  const spin=button('Girar',()=>{
    if(rotating)return stop();
    rotating=true;spin.textContent='Detener';
    let last=performance.now();
    const tick=(now:number)=>{
      if(!rotating)return;
      const center=map.getCenter();
      map.setCenter([center.lng-Math.min(100,now-last)*.003,center.lat]);
      last=now;animation=requestAnimationFrame(tick);
    };
    animation=requestAnimationFrame(tick);
  });
  spin.disabled=true;map.on('mousedown',stop);map.on('touchstart',stop);map.on('wheel',stop);
  button('Fronteras',borders);button('Recargar catálogo',reload);
  add('small').textContent='Opacidad de cámaras';
  const opacity=add('input','Opacidad de cámaras');opacity.type='range';opacity.min='10';opacity.max='100';opacity.value='100';
  opacity.oninput=()=>{
    for(const layer of ['cctv-clusters','cctv-points'])if(map.getLayer(layer)){
      map.setPaintProperty(layer,'icon-opacity',Number(opacity.value)/100);
      if(layer==='cctv-clusters')map.setPaintProperty(layer,'text-opacity',Number(opacity.value)/100);
    }
  };
  function query(){
    worker.postMessage({query:{countries:[...codes],category:category.value,provider:provider.value,mode:mode.value,search:search.value.trim(),offset}});
  }
  function reset(){offset=0;query();}
  country.onchange=()=>{
    const code=country.value;country.value='';
    if(!code||codes.has(code))return;
    codes.add(code);
    const chip=document.createElement('button');chip.textContent=countryName(code)+' ×';
    chip.onclick=()=>{chip.remove();codes.delete(code);reset();};chips.append(chip);reset();
  };
  category.onchange=provider.onchange=mode.onchange=reset;
  search.oninput=()=>{clearTimeout(timer);timer=window.setTimeout(reset,180);};
  function jump(row:Row){
    stop();map.flyTo({center:[row[1],row[2]],zoom:15,duration:900});
    void openCamera({id:row[0],name:row[3]});
  }
  results.onchange=()=>{const row=choices[results.selectedIndex-1];if(row)jump(row);results.selectedIndex=0;};
  function options(el:HTMLSelectElement,items:string[],label:string,name=(s:string)=>s){
    const value=el.value;
    el.replaceChildren(new Option(label,''),...items.map(code=>new Option(name(code),code)).sort((a,b)=>a.text.localeCompare(b.text,'es')));
    el.value=value;
  }
  let lastView='';
  function viewport(){
    const zoom=map.getZoom(),bounds=map.getBounds();
    const key=zoom<5?String(Math.floor(zoom)):JSON.stringify(bounds.toArray())+zoom;
    if(lastView===key)return;
    lastView=key;
    worker.postMessage({view:{zoom,west:bounds.getWest(),east:bounds.getEast(),north:bounds.getNorth(),south:bounds.getSouth()}});
  }
  worker.onmessage=({data})=>{
    if(data.loaded!==undefined)status.textContent=data.loaded.toLocaleString('es-AR')+' / '+index.count.toLocaleString('es-AR')+' · '+data.regional+(data.failed?' · Páginas fallidas '+data.failed:'');
    if(data.countries){
      options(country,data.countries,'Agregar país',countryName);
      options(category,data.categories,'Todos los sectores');
      options(provider,data.providers,'Todos los proveedores');
    }
    if(data.results){
      choices=data.results;random.disabled=!data.count;
      summary.textContent=data.count?(offset+1)+'–'+(offset+choices.length)+' de '+data.count.toLocaleString('es-AR'):'Sin resultados';
      prev.disabled=offset===0;next.disabled=offset+30>=data.count;
      results.replaceChildren(new Option('Abrir y centrar cámara'),...choices.map(r=>new Option(r[3]+' · '+r[4]+' · '+r[0])));
    }
    if(data.features)draw(data.features);
    if(data.choice)jump(data.choice);
  };
  worker.onerror=()=>{status.textContent='No se pudo procesar el catálogo. Recargá la capa.';};
  map.on('moveend',viewport);viewport();query();worker.postMessage({index});
  return {root,destroy(){
    stop();clearTimeout(timer);worker.terminate();map.off('moveend',viewport);
    map.off('mousedown',stop);map.off('touchstart',stop);map.off('wheel',stop);
    if(map.getProjection()?.type==='globe')map.setProjection({type:'mercator'});
  }};
}
