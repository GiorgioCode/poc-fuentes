import type {Map as GLMap} from 'maplibre-gl';

type Failure={source:string;message:string};
type MapFailure={sourceId?:string;coord?:{key?:string|number};tile?:{tileID?:{key?:string|number}};error:{message:string;url?:string;status?:number;body?:Blob}};

export function trackMapStatus(map:GLMap,container:HTMLElement,labelForSource:(source:string)=>string,handleFailure?:(failure:MapFailure)=>boolean){
  const failures=new Map<string,Failure>();let dismissed=false;
  const text=document.createElement('span'),close=document.createElement('button');
  close.type='button';close.textContent='×';close.className='icon-button';close.setAttribute('aria-label','Cerrar aviso del mapa');container.replaceChildren(text,close);
  const render=()=>{const latest=[...failures.values()].at(-1);container.hidden=dismissed||!latest;if(latest)text.textContent=latest.message;};
  const clearSource=(source:string)=>{for(const [key,failure] of failures)if(failure.source===source)failures.delete(key);render();};
  close.onclick=()=>{dismissed=true;render();};
  map.on('movestart',()=>{failures.clear();dismissed=false;render();});
  map.on('error',event=>{
    const failure=event as unknown as MapFailure,source=failure.sourceId||'map';
    if(handleFailure?.(failure))return;
    const resource=failure.error.url||failure.error.message;
    const label=source!=='seamarks-data'&&/\.pbf(?:\b|\?)/i.test(resource)?'Etiquetas del mapa':source==='ign'?'Mapa base Argenmap (IGN)':labelForSource(source);
    // URLs can carry provider parameters. Show the failure without query strings.
    const reason=failure.error.message.replace(/https?:\/\/[^\s)]+/g,value=>{try{const url=new URL(value);return url.hostname+url.pathname;}catch{return 'recurso remoto';}}).slice(0,180);
    const tile=failure.coord?.key??failure.tile?.tileID?.key;
    const key=source+':'+(tile??'source'),entry={source,message:`${label}: ${reason||'recurso no disponible'}`};
    failures.set(key,entry);
    if(failures.size>32)failures.delete(failures.keys().next().value!);
    render();
    // GeoWebCache returns the provider's diagnostic in an HTML error response.
    // Read the response already received; never request or render that HTML.
    const body=failure.error.body;
    if((source==='ign'||source==='basemap-ign')&&body instanceof Blob&&body.size<64000)void body.text().then(detail=>{
      if(failures.get(key)!==entry||!detail.includes('No space left on device'))return;
      entry.message='Mapa base Argenmap (IGN): el proveedor informó falta de espacio en su servidor. Algunas teselas no están disponibles.';render();
    }).catch(()=>{});
  });
  map.on('sourcedata',event=>{
    if(event.tile?.state!=='loaded')return;
    const tile=event.coord?.key??event.tile?.tileID?.key;
    failures.delete(event.sourceId+':'+(tile??'source'));
    // A successful load also resolves errors reported without tile metadata.
    failures.delete(event.sourceId+':source');render();
  });
  return {clearSource};
}
