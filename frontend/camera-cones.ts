import {MercatorCoordinate,type Map as GLMap} from 'maplibre-gl';

type Props=Record<string,any>;
type Direction={bearing:number;source:'published'|'estimated'|'manual';angle:number};
const compass=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSO','SO','OSO','O','ONO','NO','NNO'];
const english=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
const labels={published:'Publicada',estimated:'Estimada por el nombre',manual:'Manual'};
const storage='atlas-camera-bearings';
const layers=new Map<string,string>();
const showAll=new Set<string>();
const opened=new Map<string,string>();
const manual=new Map<string,number>();
let hover='',refresh=()=>{};
try{
  for(const [key,value] of Object.entries(JSON.parse(localStorage.getItem(storage)||'{}'))){
    if(typeof value==='number'&&value>=0&&value<360)manual.set(key,value);
  }
}catch{/* Storage may be unavailable. */}

function parseBearing(value:unknown){
  const text=String(value??'').trim().toUpperCase();
  if(/^\d{1,3}(?:\.\d+)?°?$/.test(text)){
    const n=Number(text.replace('°',''));
    if(n<=360)return n%360;
  }
  const code=text.replace(/[ -]/g,'').replace(/NORTH|SOUTH|EAST|WEST/g,w=>w[0]);
  const i=english.indexOf(code);
  if(i>=0)return i*22.5;
}

export function cameraDirection(p:Props,override?:number):Direction|undefined{
  const angle=60;
  if(override!==undefined)return {bearing:override,source:'manual',angle};
  if(String(p.camera_direction??'').includes('-'))return;
  const value=parseBearing(p.camera_direction);
  if(value!==undefined)return {bearing:value,source:'published',angle};
  if(p.approximate===true||p.approximate==='true')return;
  // Require an explicit viewing phrase. A road name or traffic direction is insufficient.
  const match=String(p.name||'').match(/\b(?:looking|facing|view towards)\s+((?:north|south)(?:[ -]?(?:east|west))?|east|west|[nesw]{1,3})\b/i);
  if(!match){
    const spanish=String(p.name||'').match(/\b(?:mirando|orientad[ao]|vista)\s+(?:hacia (?:el )?|al )(norte|noreste|noroeste|este|sureste|sur|suroeste|oeste)\b/i);
    if(!spanish||/\b(?:y|o)\s+(?:norte|sur|este|oeste)\b/i.test(p.name))return;
    const bearing=['norte','noreste','este','sureste','sur','suroeste','oeste','noroeste'].indexOf(spanish[1].toLowerCase())*45;
    return {bearing,source:'estimated',angle};
  }
  if(/\b(?:and|or)\s+(?:looking |facing )?(?:north|south|east|west|[nesw]{1,3})\b/i.test(p.name))return;
  const bearing=parseBearing(match[1]);
  if(bearing!==undefined)return {bearing,source:'estimated',angle};
}

function baseKey(layer:string,p:Props){return layer+':'+p.id;}
function key(layer:string,p:Props){
  const id=baseKey(layer,p);
  return opened.get(id)??id;
}
function describe(d?:Direction){
  if(!d)return 'Orientación desconocida';
  return d.bearing+'° '+compass[Math.round(d.bearing/22.5)%16]+' · '+labels[d.source];
}
export function cameraSummary(layer:string,p:Props){
  return describe(cameraDirection(p,manual.get(key(layer,p))));
}
export function isCamera(layer:string){return ['cctv','tfl','weathercams'].includes(layer);}
export function hoverCamera(layer:string,p?:Props){
  const next=p?baseKey(layer,p):'';
  if(next!==hover){hover=next;refresh();}
}
export function cameraVisibility(layer:string,color:string,visible:boolean){
  if(visible)layers.set(layer,color);
  else{layers.delete(layer);if(hover.startsWith(layer+':'))hover='';}
  refresh();
}

export function coneControl(layer:string){
  const panel=document.createElement('div'),label=document.createElement('label'),box=document.createElement('input');
  const note=document.createElement('p');
  label.className='cone-toggle';note.className='detail-note';
  box.type='checkbox';box.checked=showAll.has(layer);
  box.onchange=()=>{if(box.checked)showAll.add(layer);else showAll.delete(layer);refresh();};
  label.append(box,'Mostrar todos los conos visibles');
  note.textContent='Borde discontinuo para estimaciones y ajustes manuales. Apertura de referencia de 60°. El largo no indica alcance.';
  panel.append(label,note);
  return panel;
}

export function cameraEditor(layer:string,p:Props,signal:AbortSignal){
  const base=baseKey(layer,p);
  let current=base;
  const form=document.createElement('form'),summary=document.createElement('strong'),help=document.createElement('p');
  const input=document.createElement('input'),save=document.createElement('button'),reset=document.createElement('button');
  form.className='camera-orientation';
  input.type='number';input.min='0';input.max='359.99';input.step='any';input.required=true;input.placeholder='0–359°';
  input.setAttribute('aria-label','Orientación en grados');
  save.textContent='Guardar';reset.type='button';reset.textContent='Restablecer';
  const update=()=>{
    const d=cameraDirection(p,manual.get(current));
    summary.textContent='Orientación · '+describe(d);
    input.value=d?String(d.bearing):'';
    reset.disabled=!manual.has(current);
    help.textContent='N 0° · E 90° · S 180° · O 270°. 60° de apertura orientativa. Ajuste local por vista.';
    opened.set(base,current);refresh();
  };
  const persist=()=>{
    update();
    try{localStorage.setItem(storage,JSON.stringify(Object.fromEntries(manual)));}
    catch{help.textContent+=' No se pudo guardar en este navegador.';}
  };
  form.onsubmit=e=>{e.preventDefault();manual.set(current,input.valueAsNumber);persist();};
  reset.onclick=()=>{manual.delete(current);persist();};
  form.append(summary,help,input,save,reset);
  signal.addEventListener('abort',()=>{opened.delete(base);refresh();},{once:true});
  update();
  return {form,view:(id:string)=>{current=id===String(p.id)?base:layer+':'+id;update();}};
}

export function setupCones(map:GLMap){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('class','camera-cones');svg.setAttribute('aria-hidden','true');
  map.getCanvasContainer().append(svg);
  const cones:{node:SVGPolygonElement;origin:MercatorCoordinate;direction:Direction}[]=[];
  function project(){
    if(!cones.length)return;
    const length=88/(512*2**map.getZoom());
    for(const {node,origin,direction} of cones){
      const edge=(degrees:number)=>{
        const radians=degrees*Math.PI/180;
        return map.project(new MercatorCoordinate(origin.x+length*Math.sin(radians),origin.y-length*Math.cos(radians)).toLngLat());
      };
      const half=direction.angle/2;
      node.setAttribute('points',[map.project(origin.toLngLat()),edge(direction.bearing-half),edge(direction.bearing+half)].map(pt=>pt.x+','+pt.y).join(' '));
    }
  }
  refresh=()=>{
    cones.length=0;svg.replaceChildren();
    const drawn=new Set<string>();
    for(const [layer,color] of layers){
      if(!showAll.has(layer)&&!hover&&!opened.size)continue;
      const points=layer+'-points';
      if(!map.getLayer(points))continue;
      for(const f of map.queryRenderedFeatures({layers:[points]})){
        if(f.geometry.type!=='Point')continue;
        const p=f.properties,id=baseKey(layer,p);
        if(drawn.has(id)||(!showAll.has(layer)&&hover!==id&&!opened.has(id)))continue;
        drawn.add(id);
        const direction=cameraDirection(p,manual.get(key(layer,p)));
        if(!direction)continue;
        const node=document.createElementNS(ns,'polygon');
        node.dataset.source=direction.source;node.dataset.bearing=String(direction.bearing);
        node.style.color=color;
        const origin=MercatorCoordinate.fromLngLat(f.geometry.coordinates as [number,number]);
        cones.push({node,origin,direction});svg.append(node);
      }
    }
    project();
  };
  map.on('idle',refresh);
  map.on('mouseout',()=>{if(hover){hover='';refresh();}});
  map.on('movestart',()=>{hover='';refresh();});
  map.on('move',project);
  map.on('moveend',refresh);
}
