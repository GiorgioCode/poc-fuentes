import type {Map as GLMap, RasterSourceSpecification} from 'maplibre-gl';

type Basemap={id:string;name:string;source:RasterSourceSpecification};
export const BASEMAP_LAYER='basemap-raster';
const osm='© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const BASEMAPS:Basemap[]=[
  {id:'osm',name:'OpenStreetMap',source:{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,maxzoom:19,attribution:osm}},
  {id:'topo',name:'OpenTopoMap · topográfico',source:{type:'raster',tiles:['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],tileSize:256,maxzoom:17,attribution:osm+' · SRTM · © <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA</a>)'}},
  {id:'satellite',name:'Esri · imágenes satelitales',source:{type:'raster',tiles:['https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],tileSize:256,maxzoom:19,attribution:'© <a href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9">Esri, Vantor, Earthstar Geographics and the GIS User Community</a>'}},
  {id:'ign',name:'IGN · Argenmap oscuro',source:{type:'raster',tiles:['https://wms.ign.gob.ar/geoserver/gwc/service/tms/1.0.0/argenmap_oscuro@EPSG%3A3857@png/{z}/{x}/{y}.png'],scheme:'tms',tileSize:256,maxzoom:18,attribution:'<a href="https://www.ign.gob.ar/AreaServicios/Argenmap/Introduccion">IGN Argentina</a> · '+osm}},
];
export function getBasemap(id:unknown){return BASEMAPS.find(base=>base.id===id)||BASEMAPS[0];}
export function basemapSource(id:string){return 'basemap-'+id;}
export function basemapLabel(source:string){return BASEMAPS.find(base=>basemapSource(base.id)===source)?.name;}

export function setupBasemaps(map:GLMap,selector:HTMLSelectElement,status:HTMLElement,initial:string,onChange:(id:string,previousSource:string)=>void){
  let current=getBasemap(initial),switching=false;
  const attempted=new Set([current.id]);
  for(const base of BASEMAPS){const option=document.createElement('option');option.value=base.id;option.textContent=base.name;selector.append(option);}
  selector.value=current.id;
  const change=(next:Basemap,automatic=false)=>{
    if(next.id===current.id)return;
    const previous=current,previousSource=basemapSource(previous.id);
    // Replace only the basemap. Overlay sources, map event handlers and media
    // windows stay in place; each provider keeps its native tile scheme.
    if(map.getLayer(BASEMAP_LAYER))map.removeLayer(BASEMAP_LAYER);
    if(map.getSource(previousSource))map.removeSource(previousSource);
    map.addSource(basemapSource(next.id),next.source);
    const before=map.getStyle().layers?.find(layer=>layer.id!=='background')?.id;
    map.addLayer({id:BASEMAP_LAYER,type:'raster',source:basemapSource(next.id)},before);
    current=next;selector.value=next.id;switching=false;
    status.hidden=!automatic;
    status.textContent=automatic?`${previous.name} no respondió. Mostrando ${next.name}.`:'';
    onChange(next.id,previousSource);
  };
  selector.onchange=()=>{
    const next=getBasemap(selector.value);attempted.clear();attempted.add(next.id);
    status.hidden=true;
    if(map.getLayer(BASEMAP_LAYER))change(next);
    else map.once('style.load',()=>change(next));
  };
  return {handleFailure:(failure:{sourceId?:string})=>{
    if(!failure.sourceId?.startsWith('basemap-'))return false;
    // Ignore aborted or late events from a provider that was already removed.
    if(failure.sourceId!==basemapSource(current.id)||switching)return true;
    const next=['osm','topo','satellite'].map(id=>getBasemap(id)).find(base=>!attempted.has(base.id));
    if(!next)return false;
    attempted.add(next.id);switching=true;
    queueMicrotask(()=>change(next,true));
    return true;
  }};
}
