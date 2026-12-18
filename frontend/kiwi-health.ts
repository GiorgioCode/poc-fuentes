import type {Map as GLMap} from 'maplibre-gl';

const labels={
  audio:'Audio recibido recientemente',available:'Responde con cupo',unknown:'Sin comprobar',
  busy:'Ocupado',unreachable:'Sin respuesta',offline:'Fuera de servicio',restricted:'Solo visor del operador'
};
type State=keyof typeof labels;
const colors:Record<State,string>={audio:'#52ef92',available:'#54c8ff',unknown:'#ffce53',
  busy:'#ff8b36',unreachable:'#ff5365',offline:'#ff5365',restricted:'#a3acb8'};
const checking=new Set<string>();
const observations=new Map<string,{state:State;until:number}>();
let update=(id:string,state:State|null)=>{};

export function noteReceiver(id:string,state:State){
  if(!Object.hasOwn(labels,state))return;
  observations.set(id,{state,until:Date.now()+(state==='audio'?600000:60000)});
  update(id,state);
}
export function receiverLabel(id:string){
  const entry=observations.get(id);
  return entry&&entry.until>Date.now()?labels[entry.state]:undefined;
}
export function kiwiLegend(){
  const legend=document.createElement('div');legend.className='kiwi-legend';
  for(const [key,label] of Object.entries(labels)){
    if(key==='offline')continue;
    const item=document.createElement('span');item.style.setProperty('--dot',colors[key as State]);
    item.textContent=key==='unreachable'?'Sin respuesta o fuera de servicio':label;legend.append(item);
    if(key==='unknown'){
      const active=document.createElement('span');
      active.className='kiwi-check-label';active.textContent='Comprobando…';
      active.hidden=!checking.size;legend.append(active);
    }
  }
  return legend;
}

export function setupKiwiHealth(map:GLMap){
  const id='kiwisdr';
  map.addLayer({id:'kiwisdr-health',source:id,type:'circle',filter:['!', ['has','point_count']],
    paint:{'circle-radius':5,'circle-stroke-width':1.5,'circle-stroke-color':'#09182a','circle-translate':[10,-10],
      'circle-color':['coalesce',['feature-state','healthColor'],['case',
        ['==',['get','ext_api'],0],colors.restricted,
        ['all',['>', ['to-number',['get','users_max'],0],0],
          ['>=',['to-number',['get','users'],0],['to-number',['get','users_max'],0]]],colors.busy,
        colors.unknown]]}});
  update=(key,state)=>map.setFeatureState({source:id,id:key},{healthColor:state?colors[state]:null});
  const rings=new Map<string,HTMLElement>();
  function positionRings(){
    if(!checking.size)return;
    const visible=new Set<string>();
    for(const f of map.queryRenderedFeatures({layers:['kiwisdr-health']})){
      const key=String(f.properties.id);
      if(!checking.has(key)||f.geometry.type!=='Point')continue;
      visible.add(key);
      let ring=rings.get(key);
      if(!ring){
        ring=document.createElement('span');
        ring.className='kiwi-check-ring';ring.setAttribute('aria-hidden','true');
        map.getCanvasContainer().append(ring);rings.set(key,ring);
      }
      const point=map.project(f.geometry.coordinates as [number,number]);
      // Same viewport offset as the health dot.
      ring.style.transform='translate('+(point.x+10)+'px,'+(point.y-10)+'px)';
    }
    for(const [key,ring] of rings){
      if(!visible.has(key)){ring.remove();rings.delete(key);}
    }
  }
  function finish(){
    checking.clear();
    map.off('render',positionRings);
    for(const ring of rings.values())ring.remove();
    rings.clear();
    const label=document.querySelector<HTMLElement>('.kiwi-check-label');
    if(label)label.hidden=true;
  }
  let timer=0;
  async function checkVisible(){
    if(checking.size||document.hidden||map.isMoving()||map.getLayoutProperty('kiwisdr-points','visibility')==='none')return;
    for(const [key,entry] of observations){
      if(entry.until<=Date.now()){observations.delete(key);update(key,null);}
    }
    const ids=new Set<string>();
    for(const {properties:p} of map.queryRenderedFeatures({layers:['kiwisdr-points']})){
      if(!/^[a-f0-9]{20}$/.test(p.id)||observations.has(p.id)||String(p.ext_api)==='0')continue;
      ids.add(p.id);
      if(ids.size===4)break;
    }
    if(!ids.size)return;
    for(const key of ids)checking.add(key);
    const label=document.querySelector<HTMLElement>('.kiwi-check-label');
    if(label)label.hidden=false;
    map.on('render',positionRings);
    positionRings();
    try{
      const res=await fetch('/api/receivers/status?ids='+[...ids].join(','),{signal:AbortSignal.timeout(14000)});
      if(!res.ok)return;
      const data=await res.json();
      for(const receiver of data.receivers){
        if(!observations.has(receiver.id))noteReceiver(receiver.id,receiver.state);
      }
    }catch{/* Keep the catalog indication when the check is inconclusive. */}
    finally{finish();}
  }
  const schedule=()=>{clearTimeout(timer);timer=window.setTimeout(checkVisible,900);};
  map.on('moveend',schedule);
  map.once('idle',schedule);
  const interval=window.setInterval(checkVisible,20000);
  map.on('remove',()=>{finish();clearTimeout(timer);clearInterval(interval);update=()=>{};});
}
