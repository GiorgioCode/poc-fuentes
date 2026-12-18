// Each entry names a branch and its layer IDs. A trailing * matches a family.
const topics: Record<string, Record<string,string[]>> = {
  'Cámaras y radio': {
    'Cámaras públicas y viales': ['cctv','tfl','weathercams'],
    'Radio y comunicaciones': ['kiwisdr','radio_ar','radio_world'],
  },
  'Transporte y movilidad': {
    'Aviación': ['aircraft','airports'],
    'Navegación marítima': ['vessels','seamarks','kartverket-nautical-charts'],
    'Ferrocarriles': ['trains','rail_fi','renfe','renfe_ld'],
    'Colectivos': ['rio_bus','rio_brt'],
    'Bicicletas compartidas': ['bike_*'],
  },
  'Ambiente y emergencias': {
    'Sismos, volcanes y desastres': ['earthquakes','volcanoes','gdacs','eonet'],
    'Tiempo y calidad del aire': ['weather','cyclones','airquality','noaa_*'],
    'Agua y océanos': ['water','tides','marine','usgs-hydrography','kartverket-depth'],
    'Biodiversidad': ['gbif','wildlife'],
  },
  'Espacio y astronomía': {
    'Satélites y órbitas': ['satellites','orbit_*'],
    'Estaciones y lanzamientos': ['satnogs','launches'],
    'Sol y meteorología espacial': ['night','spaceweather'],
  },
  'Imágenes terrestres': {
    'Observación satelital': ['modis','viirs','hls_s30','hls_l30','sentinel'],
    'Luces nocturnas': ['nightlights','blackmarble'],
    'Imágenes de EE. UU.': ['ak-statewide-imagery','ar-statewide-imagery','dc-statewide-imagery','id-statewide-imagery','mt-statewide-imagery','nc-statewide-imagery','ny-statewide-imagery','oh-statewide-imagery','or-statewide-imagery','pa-statewide-imagery','tx-statewide-imagery','vt-statewide-imagery'],
    'Ortofotos de Europa': ['bayern-dop40','ee-maa-amet-ortofoto','ign-orthophotos-france','nrw-dop','pnoa-ma','swisstopo-swissimage','wallonie-ortho'],
    'Imágenes de Asia y Oceanía': ['gsi-japan-photo','nsw-imagery'],
  },
  'Cartografía y territorio': {
    'Poblaciones y límites': ['cities','towns','countries','states_provinces','kartverket-admin-units','kartverket-cadastre'],
    'Geología y relieve': ['regions','geology','relief','kartverket-hillshade','kartverket-terrain-relief'],
    'Mapas y topografía': ['gsi-japan-map','usgs-topo','bkg-topplus-open','kartverket-topo*','ski'],
  },
  'Infraestructura': {
    'Energía y obras hidráulicas': ['power','dams'],
    'Redes y centros de datos': ['datacenters','cables','landings'],
    'Defensa': ['osm_areas'],
  },
  'Información y noticias': {
    'Medios y entidades': ['gdelt','wikidata'],
    'Internet y ciberseguridad': ['ioda','kev'],
  },
};

type Source = {id:string;name:string;group:string;source:string;coverage:string};
export function normalizeQuery(text:string){
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').trim();
}

export function sourceTree<T extends Source>(layers:T[],query:string){
  const tree=new Map<string,Map<string,T[]>>();
  const remaining=new Map(layers.map(l=>[l.id,l]));
  const terms=normalizeQuery(query).split(/\s+/);
  function add(topic:string,branch:string,l:T){
    remaining.delete(l.id);
    const text=normalizeQuery([topic,branch,l.name,l.source,l.coverage,l.group,l.id].join(' '));
    if(!terms.every(term=>text.includes(term)))return;
    if(!tree.has(topic))tree.set(topic,new Map());
    const branches=tree.get(topic)!;
    if(!branches.has(branch))branches.set(branch,[]);
    branches.get(branch)!.push(l);
  }
  for(const [topic,branches] of Object.entries(topics)){
    for(const [branch,patterns] of Object.entries(branches)){
      for(const pattern of patterns){
        if(pattern.endsWith('*')){
          for(const l of remaining.values())if(l.id.startsWith(pattern.slice(0,-1)))add(topic,branch,l);
        }else{
          const l=remaining.get(pattern);
          if(l)add(topic,branch,l);
        }
      }
    }
  }
  for(const l of remaining.values())add('Otras fuentes',l.group,l);
  return tree;
}
