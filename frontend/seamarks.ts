import type {Map as GLMap,MapGeoJSONFeature,VectorSourceSpecification} from 'maplibre-gl';

const types:Record<string,string>={
  buoy_lateral:'Boya lateral',buoy_cardinal:'Boya cardinal',buoy_special_purpose:'Boya especial',
  buoy_isolated_danger:'Boya de peligro aislado',buoy_safe_water:'Boya de aguas seguras',
  beacon_lateral:'Baliza lateral',beacon_cardinal:'Baliza cardinal',beacon_special_purpose:'Baliza especial',
  light_major:'Luz principal',light_minor:'Luz secundaria',light_float:'Luz flotante',
  harbour:'Puerto',landmark:'Punto de referencia',rock:'Roca',wreck:'Naufragio',
  anchorage:'Fondeadero',mooring:'Amarre',obstruction:'Obstrucción',notice:'Señal informativa'
};

const terms:Record<string,string>={
  red:'Rojo',green:'Verde',yellow:'Amarillo',black:'Negro',white:'Blanco',blue:'Azul',orange:'Naranja',
  port:'Babor',starboard:'Estribor',north:'Norte',south:'Sur',east:'Este',west:'Oeste',
  pillar:'Pilar',can:'Cilíndrica',conical:'Cónica',spherical:'Esférica',spar:'Pértiga',
  '2_spheres':'Dos esferas',sphere:'Esfera',horizontal:'Horizontal',vertical:'Vertical',
  'iala-a':'IALA A','iala-b':'IALA B'
};
function describe(value?:string){
  if(!value)return;
  if(Object.hasOwn(terms,value))return terms[value];
  return String(value).split(/[;_]/).map(word=>Object.hasOwn(terms,word)?terms[word]:word).join(' ');
}

function signal(f:MapGeoJSONFeature){
  if(f.geometry.type!=='Point')return;
  const a=f.properties, coordinates=f.geometry.coordinates;
  const type=String(a['seamark:type']||a.type||'');
  const kind=Object.hasOwn(types,type)?types[type]:type.replaceAll('_',' ')||'Señal marítima';
  return {type:'Feature' as const,geometry:f.geometry,properties:{
    attributes:a,coordinates,kind,category:describe(a.category),color:describe(a.color),id:[a.osm_id,type,...coordinates].join('/'),
    name:a['name:es']||a['seamark:name']||a.name||kind
  }};
}

export function seamarkFields(p:Record<string,any>){
  const a=p.attributes,[lon,lat]=p.coordinates;
  return {
    'Tipo de señal':p.kind,'Coordenadas aproximadas':lat.toFixed(5)+'°, '+lon.toFixed(5)+'°',
    'Categoría':describe(a.category),'Forma':describe(a.shape),'Color':describe(a.color),'Patrón de color':describe(a.color_pattern),
    'Marca de tope':describe(a.topmark_shape),'Color de la marca':describe(a.topmark_color),
    'Característica luminosa':a.light||a['seamark:light:character'],
    'Color de la luz':describe(a.light_color||a['seamark:light:colour']),
    'Período (s)':a['seamark:light:period'],'Alcance publicado (mn)':a['seamark:light:range'],
    'Altura de la luz (m)':a['seamark:light:height'],'Sistema':describe(a['seamark:'+a.type+':system']),
    'Descripción':a.description,'Operador':a.operator,'Identificador OSM':a.osm_id
  };
}

export function bindSeamarks(map:GLMap,source:VectorSourceSpecification,visibility:'visible'|'none',
  preview:(f:GeoJSON.Feature)=>void,clear:()=>void,open:(props:Record<string,unknown>)=>void){
  const id='seamarks-data',layer='seamarks-points';
  if(map.getSource(id))return;
  map.addSource(id,source);
  // The only visible artwork is the OpenSeaMap raster. These circles are hit targets.
  map.addLayer({id:layer,source:id,'source-layer':'seamark',type:'circle',
    filter:['==',['geometry-type'],'Point'],layout:{visibility},
    paint:{'circle-radius':18,'circle-opacity':0}});
  function nearest(features:MapGeoJSONFeature[]|undefined,point:{x:number;y:number}){
    let best:MapGeoJSONFeature|undefined,distance=Infinity;
    for(const feature of features||[]){
      if(feature.geometry.type!=='Point')continue;
      const pos=map.project(feature.geometry.coordinates as [number,number]);
      const d=Math.hypot(pos.x-point.x,pos.y-point.y);
      if(d<distance){best=feature;distance=d;}
    }
    return best&&signal(best);
  }
  map.on('mousemove',layer,e=>{
    const feature=nearest(e.features,e.point);
    if(feature){map.getCanvas().style.cursor='pointer';preview(feature);}
  });
  map.on('mouseleave',layer,()=>{map.getCanvas().style.cursor='';clear();});
  map.on('click',layer,e=>{
    const feature=nearest(e.features,e.point);
    if(feature){clear();open(feature.properties);}
  });
}
