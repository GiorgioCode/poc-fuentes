type Props = Record<string, any>;
export type IntelligenceHost = {
  panel: (kind:string,title:string)=>{c:HTMLElement;token:number};
  current: (token:number)=>boolean;
  table: (container:HTMLElement,fields:Props)=>void;
  focus: (entity:Props)=>void;
};
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string,className?:string){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;}
function date(value:unknown){return value?new Date(String(value)).toLocaleString('es-AR'):'No publicada';}
function link(text:string,url:string){const a=el('a',text,'external-link');a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;}
async function api(path:string){const r=await fetch(path);const d=await r.json();if(!r.ok)throw Error(d.detail||r.statusText);return d;}

export function renderIntelligence(id:string,p:Props,c:HTMLElement,host:IntelligenceHost){
  if(id==='spaceweather'&&p.summary){
    const summary=p.summary,card=el('div',undefined,'space-card');
    card.append(el('span','ÍNDICE PLANETARIO KP','eyebrow'),el('strong',Number(summary.kp).toFixed(2),'kp-value'),el('p',`Observación: ${date(summary.observed_at)}`,'muted'));
    const scales=el('div',undefined,'scale-badges');
    for(const [key,name] of [['G','Actividad geomagnética'],['R','Apagones de radio'],['S','Radiación solar']]){
      const badge=el('span',`${key}${summary[key]??'—'} · ${name}`);badge.className=Number(summary[key])>0?'elevated':'';scales.append(badge);
    }card.append(scales);c.append(card);
    if(p.history?.length){
      const canvas=el('canvas');canvas.width=600;canvas.height=180;canvas.className='kp-chart';canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Historial Kp, escala de 0 a 9; muestras de tres horas');const ctx=canvas.getContext('2d')!;
      ctx.fillStyle='#0b1824';ctx.fillRect(0,0,600,180);ctx.strokeStyle='#466071';ctx.lineWidth=1;
      for(const value of [0,5,9]){const y=160-value/9*140;ctx.beginPath();ctx.moveTo(30,y);ctx.lineTo(590,y);ctx.stroke();ctx.fillStyle='#aac0ce';ctx.font='18px sans-serif';ctx.fillText(String(value),5,y+6);}
      ctx.strokeStyle='#ef9cff';ctx.lineWidth=3;ctx.beginPath();p.history.forEach((r:Props,i:number)=>{const x=30+i/Math.max(1,p.history.length-1)*550,y=160-Math.max(0,Math.min(9,r.kp))/9*140;if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.stroke();c.append(canvas,el('p','Historial Kp · intervalos de 3 h · la línea de 5 indica el umbral de tormenta geomagnética.','detail-note'));
    }
    c.append(el('h3','Boletines publicados'));
    for(const item of p.items||[]){const d=el('details');d.append(el('summary',`${item.name} · ${date(item.observed_at)}`),el('pre',item.description,'bulletin'));c.append(d);}
  }
  if(id==='kev'){
    c.append(el('h3','Consultar catálogo KEV'));
    if(p.summary)host.table(c,{'Versión':p.summary.version,'Publicado':date(p.summary.released_at),'Vulnerabilidades':p.summary.total});
    const input=el('input');input.type='search';input.placeholder='CVE, proveedor o producto';input.setAttribute('aria-label','Buscar vulnerabilidades KEV');
    const filter=el('label',undefined,'inline-filter'),checkbox=el('input');checkbox.type='checkbox';filter.append(checkbox,document.createTextNode('Uso conocido en ransomware'));
    const status=el('p',undefined,'muted'),list=el('div',undefined,'intelligence-list');
    const render=()=>{
      const q=input.value.trim().toLowerCase(),rows=(p.items||[]).filter((r:Props)=>(!checkbox.checked||r.ransomware==='Known')&&`${r.id} ${r.name} ${r.vendor} ${r.product}`.toLowerCase().includes(q));
      list.replaceChildren();status.textContent=`${rows.length} resultados · mostrando ${Math.min(rows.length,100)}`;
      for(const row of rows.slice(0,100)){const button=el('button',`${row.id} · ${row.vendor||''}\n${row.product||row.name}`,'result-button');button.onclick=()=>{
        const {c:detail}=host.panel('CISA KEV',row.id);detail.append(el('h3',row.name),el('p',row.description,'detail-note'));
        host.table(detail,{'Proveedor':row.vendor,'Producto':row.product,'Agregada al catálogo':row.date_added,'Fecha objetivo publicada por CISA':row.due_date,'Uso en ransomware':row.ransomware,'Acción publicada':row.required_action,'Notas':row.notes});detail.append(link('Consultar CVE en NVD',row.source_url),el('p','La entrada describe una vulnerabilidad explotada conocida; no identifica una víctima ni un ataque en este mapa.','muted'));
      };list.append(button);}
    };input.oninput=render;checkbox.onchange=render;c.append(input,filter,status,list);render();
  }
  if(id==='wikidata'){
    const form=el('form',undefined,'entity-search'),input=el('input');input.type='search';input.required=true;input.minLength=2;input.maxLength=120;input.placeholder='Nombre de la entidad';input.setAttribute('aria-label','Buscar entidades Wikidata');
    const button=el('button','Buscar entidades','primary');button.type='submit';const status=el('p','','muted'),list=el('div',undefined,'intelligence-list');
    let searchVersion=0;form.append(input,button);c.append(form,status,list);
    form.onsubmit=async e=>{e.preventDefault();const version=++searchVersion;button.disabled=true;status.textContent='Consultando Wikidata…';list.replaceChildren();
      try{const result=await api('/api/wikidata/search?q='+encodeURIComponent(input.value.trim()));if(version!==searchVersion||!c.isConnected)return;status.textContent=`${result.items.length} coincidencias`;
        for(const item of result.items){const b=el('button',`${item.name} (${item.id})\n${item.description||''}`,'result-button');b.onclick=()=>void openEntity(item.id,host);list.append(b);}
      }catch(error){if(version===searchVersion)status.textContent='No se pudo consultar Wikidata: '+String(error);}finally{button.disabled=false;}
    };
  }
}

export async function openEntity(qid:string,host:IntelligenceHost){
  const {c,token}=host.panel('WIKIDATA · ENTIDADES Y RELACIONES',qid);const status=el('p','Consultando entidad y relaciones…','muted');c.append(status);
  try{const entity=await api('/api/wikidata/entities/'+encodeURIComponent(qid));if(!host.current(token))return;
    c.replaceChildren(el('h2',entity.name),el('p',entity.description,'muted'),link('Abrir entidad original',entity.source_url));
    if(entity.data.features.length){const b=el('button','Ubicar entidad en el mapa','primary');b.onclick=()=>host.focus(entity);c.append(b,el('p','Coordenadas P625 publicadas por Wikidata.','detail-note'));}
    else c.append(el('p','Esta entidad no publica coordenadas terrestres P625.','detail-note'));
    c.append(el('h3','Relaciones publicadas'));
    if(!entity.relations.length)c.append(el('p','Sin relaciones de los tipos consultados.','muted'));
    for(const r of entity.relations){const button=el('button',`${r.relation} (${r.property})\n${r.name} (${r.target})`,'result-button');button.onclick=()=>void openEntity(r.target,host);c.append(button);}
  }catch(error){if(host.current(token))status.textContent='No se pudo consultar la entidad: '+String(error);}
}

export async function relatedNews(c:HTMLElement,identifier:string,host:IntelligenceHost,token:number){
  const block=el('div');c.append(block);
  try{const result=await api('/api/gdelt/'+encodeURIComponent(identifier)+'/related');if(!host.current(token))return;
    block.append(el('h3','Eventos vinculados a la misma noticia'),el('p',result.note,'muted'));
    for(const event of result.events)block.append(el('p',`${event.name} · CAMEO ${event.event_code} · fecha del evento ${event.event_date}`,'detail-note'));
  }catch{if(host.current(token))block.append(el('p','No se pudieron consultar los eventos vinculados.','muted'));}
}
