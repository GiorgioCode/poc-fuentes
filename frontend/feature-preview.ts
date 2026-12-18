import {receiverLabel} from './kiwi-health';
import {cameraSummary,isCamera} from './camera-cones';
import {Popup, type Map as GLMap, type GeoJSONSource} from 'maplibre-gl';
import {ageText,motionProjection} from './motion';
import {topicNames} from './news-topics';
type Props=Record<string,any>;
function text(tag:string,value:string){const n=document.createElement(tag);n.textContent=value;return n;}
export function featureFacts(id:string,p:Props){
  const facts:string[]=[];
  const add=(value:unknown,suffix='')=>{if(value!==null&&value!==undefined&&value!=='')facts.push(String(value)+suffix);};
  if(id==='aircraft'){add(p.registration);add(p.aircraft_type);add(p.altitude_ft==='ground'?'En tierra':p.altitude_ft,p.altitude_ft==='ground'?'':' ft');add(p.speed_knots,' kn');add(p.classification);}
  if(id==='vessels'){add(p.mmsi?'MMSI '+p.mmsi:null);add(p.speed_knots,' kn');add(p.nav_status);add(p.destination?'Destino declarado: '+p.destination:null);}
  if(id==='seamarks'){if(p.name!==p.kind)add(p.kind);add(p.category);add(p.color);add(p.attributes.light);}
  if(id==='satellites'){add(p.altitude_km,' km de altitud');facts.push('Posición calculada con SGP4');}
  if(id==='earthquakes'){add(p.magnitude!==undefined?'Magnitud '+p.magnitude:null);add(p.depth_km,' km de profundidad');}
  if(id==='power'){add(p.fuel);add(p.capacity_mw,' MW');add(p.catalog_version||'Catálogo histórico; sin estado operativo');}
  if(id==='trains'){add(p.status);add(p.speed!==undefined?'Velocidad publicada: '+p.speed:null);facts.push('Posición publicada; no se extrapola fuera de las vías');}
  if(id==='gdelt'){add(p.event_date?'Evento: '+p.event_date:null);const topics=topicNames(p.topics);if(topics.length)facts.push('Temas orientativos: '+topics.join(' · '));facts.push('Ubicación extraída de una noticia');}
  if(id==='weather'){add(p.severity);if(p.expires)facts.push('Vence: '+new Date(p.expires).toLocaleString('es-AR'));}
  if(id==='ioda')facts.push('Señal de red; referencia nacional aproximada');
  if(isCamera(id))facts.push(cameraSummary(id,p));
  if(id==='kiwisdr'){
    const checked=receiverLabel(String(p.id));
    if(checked)facts.push(checked);
    else if(String(p.ext_api)==='0')facts.push('Solo visor del operador según el directorio');
    else if(Number(p.users_max)>0)facts.push(p.users+'/'+p.users_max+' usuarios según el directorio');
  }
  if(id==='satnogs'){add(p.status);facts.push('Estación receptora; no una posición orbital');}
  if(p.approximate===true||p.approximate==='true')facts.push('Ubicación aproximada');
  return facts;
}

export function setupFeaturePreview(map:GLMap){
  const source='feature-preview',popup=new Popup({closeButton:false,closeOnClick:false,maxWidth:'320px',className:'feature-preview',offset:22});
  let active='',activeLayer='',timer:ReturnType<typeof setTimeout>|undefined;
  const clear=(layer?:string)=>{if(layer&&activeLayer!==layer)return;active='';activeLayer='';clearTimeout(timer);popup.remove();const data=map.getSource(source) as GeoJSONSource|undefined;data?.setData({type:'FeatureCollection',features:[]});};
  const show=(id:string,feature:GeoJSON.Feature,color:string,stale=false)=>{
    if(feature.geometry.type!=='Point')return;
    const p=feature.properties||{},key=id+':'+String(p.id);if(key===active)return;
    clear();active=key;activeLayer=id;
    const content=text('div','');content.append(text('strong',String(p.name||'Elemento publicado')));
    for(const fact of featureFacts(id,p))content.append(text('p',fact));
    content.append(text('small',(id==='seamarks'?'Metadatos disponibles':id==='cctv'?'Captura no publicada':id==='power'?'Catálogo histórico':ageText(p.observed_at))+(stale?' · caché anterior':'')));
    if(['aircraft','vessels'].includes(id)){
      const projection=stale?{lines:[],validForMs:0,note:'Sin proyección: la fuente conserva datos anteriores.'}:motionProjection(id,feature.geometry.coordinates,p);
      content.append(text('p',projection.note));
      if(projection.lines.length){
        if(!map.getSource(source)){
          map.addSource(source,{type:'geojson',data:{type:'FeatureCollection',features:[]}});
          map.addLayer({id:source+'-halo',type:'line',source,paint:{'line-color':'#07121c','line-width':6}});
          map.addLayer({id:source+'-line',type:'line',source,paint:{'line-color':color,'line-width':3,'line-dasharray':[2,2]}});
        }
        map.setPaintProperty(source+'-line','line-color',color);
        (map.getSource(source) as GeoJSONSource).setData({type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'MultiLineString',coordinates:projection.lines},properties:{}}]});
        // Expire a projected path even if the pointer stays still.
        timer=setTimeout(()=>clear(),projection.validForMs);
      }
    }
    popup.setOffset(isCamera(id)?94:id==='seamarks'?42:22).setLngLat(feature.geometry.coordinates as [number,number]).setDOMContent(content).addTo(map);
  };
  map.on('movestart',()=>clear());map.on('remove',()=>clear());
  return {show,clear};
}
