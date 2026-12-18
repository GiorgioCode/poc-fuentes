import type {Map as GLMap} from 'maplibre-gl';

export type AtlasMetadata={
  independent?:boolean;icon?:string;credit?:string;local?:boolean;area_query?:boolean;
  view?:[number,number,number];
};
export type ImageSource={
  products?:{name:string;periods:[string,string][];tile:string}[];
  tiles:string[];maxzoom:number;date:string;attribution:string;dated:boolean;
  minzoom?:number;size?:number;bounds?:[number,number,number,number];scheme?:'xyz'|'tms';
};
export function terrain(map:GLMap,id:string,r:ImageSource,visibility:'none'|'visible',opacity:number,before?:string){
  if(map.getSource(id))return;
  map.addSource(id,{type:'raster-dem',encoding:'terrarium',tiles:r.tiles,tileSize:r.size||512,
    maxzoom:r.maxzoom,attribution:r.attribution});
  map.addLayer({id:id+'-relief',type:'hillshade',source:id,layout:{visibility},
    paint:{'hillshade-exaggeration':opacity}},before);
}

export const extraLabels:Record<string,string>={
  airport_code:'IATA / identificador',runways:'Pistas',population:'Población del catálogo',operator:'Operador',
  code:'Código',last_eruption:'Última erupción registrada (año)',elevation_m:'Elevación (m)',
  event_date:'Fecha publicada',unit:'Unidad',wind_knots:'Viento (nudos)',pressure_mb:'Presión (hPa)',
  us_aqi:'Índice de calidad del aire (EE. UU.)',pm2_5:'PM2,5 (µg/m³)',pm10:'PM10 (µg/m³)',
  ozone:'Ozono (µg/m³)',nitrogen_dioxide:'NO₂ (µg/m³)',cloud_cover:'Nubosidad (%)',
  route:'Línea',trip:'Servicio',stop:'Parada informada',speed_kmh:'Velocidad (km/h)',
  bikes:'Bicicletas disponibles',docks:'Anclajes libres',license:'Licencia'
};

export function photoPanel(c:HTMLElement,id:string,p:Record<string,unknown>,onView?:(id:string)=>void){
  let pictures:string[]=[];
  if(id==='weathercams'&&typeof p.camera_views==='string'){
    pictures=p.camera_views.split(',').filter(code=>/^C\d{7}$/.test(code)).map(code=>'https://weathercam.digitraffic.fi/'+code+'.jpg');
  }
  if(id==='tfl'&&typeof p.picture==='string'&&p.picture.startsWith('https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/'))pictures=[p.picture];
  if(!pictures.length)return;
  const image=document.createElement('img'),note=document.createElement('p');
  image.className='atlas-photo';image.alt=String(p.name);image.referrerPolicy='no-referrer';
  note.className='detail-note';
  const change=(index:number)=>{
    if(typeof p.camera_views==='string')onView?.(p.camera_views.split(',')[index]);
    image.hidden=false;image.src=pictures[index];note.textContent='Cargando imagen…';
  };
  image.onload=()=>{note.textContent='Imagen del proveedor · hora de captura sin verificar';};
  image.onerror=()=>{image.hidden=true;note.textContent='Imagen no disponible.';};
  c.append(image,note);
  if(pictures.length>1){
    const select=document.createElement('select');
    select.setAttribute('aria-label','Vista de cámara');
    pictures.forEach((_,i)=>select.add(new Option('Vista '+(i+1),String(i))));
    select.onchange=()=>change(select.selectedIndex);c.append(select);
  }
  change(0);
}

export function featureList(c:HTMLElement,data:GeoJSON.FeatureCollection,choose:(f:GeoJSON.Feature)=>void){
  const input=document.createElement('input'),list=document.createElement('div');
  input.type='search';input.placeholder='Buscar en esta capa';input.setAttribute('aria-label',input.placeholder);
  list.className='system-list';
  const render=()=>{
    const q=input.value.trim().toLocaleLowerCase();list.replaceChildren();
    for(const f of data.features){
      const p=f.properties||{};
      const label=[p.name,p.airport_code,p.country,p.location,p.route,p.event_date].filter(Boolean).join(' · ');
      if(q&&!label.toLocaleLowerCase().includes(q))continue;
      const button=document.createElement('button');button.textContent=label;button.onclick=()=>choose(f);
      list.append(button);
      if(list.childElementCount>=50)break;
    }
    if(!list.childElementCount)list.textContent='Sin coincidencias.';
  };
  const note=document.createElement('p');note.className='detail-note';
  note.textContent='Hasta 50 coincidencias.';
  input.oninput=render;c.append(input,note,list);render();
}
