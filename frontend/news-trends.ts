import {openNewsWorkspace} from './source-windows';
import {INTELLIGENCE_TOPICS,NEWS_TOPICS,readArray,topicNames} from './news-topics';
import './news-analysis.css';

type Props=Record<string,any>;
type NewsHost={onMap?:(data:GeoJSON.FeatureCollection,articles:Props[])=>void;onLocate?:(article:Props)=>void;onFilters?:(topics:string[],restricted:boolean)=>void;onClose?:()=>void};
const EMPTY_MAP:GeoJSON.FeatureCollection={type:'FeatureCollection',features:[]};
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string,cls?:string){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;}
function button(text:string,cls?:string){const node=el('button',text,cls);node.type='button';return node;}
function date(value:unknown){const parsed=new Date(String(value||''));return Number.isNaN(parsed.valueOf())?'Fecha no publicada':parsed.toLocaleString('es-AR',{timeZoneName:'short'});}
function timestamp(article:Props){return String(article.published_at||article.observed_at||article.date_at||'');}
function dateLabel(article:Props){return `${article.date_kind==='observed'||(!article.published_at&&article.observed_at)?'Observada':'Publicada'}: ${date(timestamp(article))}`;}
function key(article:Props){return String(article.source_url||article.url||article.id);}
function family(article:Props){return String(article.publisher_group||article.publisher||'Medio publicado');}
function title(article:Props){return String(article.title||article.name||'Noticia sin titular publicado');}
function link(text:string,url:unknown){const node=el('a',text,'external-link');try{const target=new URL(String(url));if(['http:','https:'].includes(target.protocol)){node.href=target.href;node.target='_blank';node.rel='noopener noreferrer';}}catch{}return node;}
function option(value:string,label:string){const node=el('option',label);node.value=value;return node;}
function field(label:string,control:HTMLElement){const node=el('label',undefined,'news-analysis-field');node.append(el('span',label),control);return node;}
function locations(article:Props){return readArray(article.locations);}
function uniqueArticles(articles:Props[]){return [...new Map(articles.map(article=>[key(article),article])).values()];}

/** One workspace for the search, coverage ranking, article reader and geographic layer. */
export function openNewsTrends(topics:string[],restricted:boolean,onRead:(article:Props)=>void,host?:NewsHost){
  void openNewsWorkspace((content,signal)=>{
    content.classList.add('news-analysis');
    const node=content.closest<HTMLElement>('.source-window')!;
    node.classList.add('news-analysis-window');
    const form=el('form',undefined,'news-analysis-controls'),search=el('input');
    search.type='search';search.placeholder='Buscar en titulares y resúmenes';search.maxLength=180;
    search.setAttribute('aria-label','Buscar noticias por tópico, actor o lugar');
    const submit=el('button','Buscar noticias','news-analysis-search-button');submit.type='submit';
    const searchRow=el('div',undefined,'news-analysis-search');searchRow.append(field('Tema, actor o lugar',search),submit);
    const period=el('select');period.setAttribute('aria-label','Período de noticias');
    for(const [hours,name] of [[24,'Últimas 24 horas'],[48,'Últimas 48 horas'],[72,'Últimas 72 horas'],[168,'Última semana'],[720,'Último mes (30 días)']] as const)period.append(option(String(hours),name));
    const country=el('select');country.setAttribute('aria-label','País de las noticias');country.append(option('','Todos los países'));
    const publisher=el('select');publisher.setAttribute('aria-label','Medio de las noticias');publisher.append(option('','Todos los medios'));
    const position=el('select');position.setAttribute('aria-label','Localización de las noticias');
    position.append(option('all','Con y sin ubicación'),option('located','Con ubicación'),option('unlocated','Sin ubicación'));
    const filters=el('div',undefined,'news-analysis-filters');filters.append(field('Período',period),field('País mencionado',country),field('Medio',publisher),field('Localización',position));

    const themes=el('details',undefined,'news-analysis-themes'),themeSummary=el('summary');themes.append(themeSummary);
    const themesBody=el('div',undefined,'news-analysis-themes-body'),restriction=el('input');restriction.type='checkbox';restriction.checked=restricted;restriction.setAttribute('aria-label','Filtrar por los temas seleccionados');
    const restrictLabel=el('label',undefined,'topic-option');restrictLabel.append(restriction,document.createTextNode('Filtrar por los temas seleccionados'));
    const themeActions=el('div',undefined,'news-analysis-topic-actions'),intel=button('Inteligencia y seguridad'),all=button('Todos los temas'),none=button('Ninguno');themeActions.append(intel,all,none);
    const topicGrid=el('div',undefined,'news-analysis-topic-grid'),topicBoxes=new Map<string,HTMLInputElement>();
    for(const [id,label] of NEWS_TOPICS){const input=el('input');input.type='checkbox';input.checked=topics.includes(id);input.setAttribute('aria-label','Tema de análisis: '+label);topicBoxes.set(id,input);const item=el('label',undefined,'topic-option');item.append(input,document.createTextNode(label));topicGrid.append(item);}
    const topicNote=el('p','Clasificación temática automática.','detail-note');
    themesBody.append(restrictLabel,themeActions,topicGrid,topicNote);themes.append(themesBody);form.append(searchRow,filters,themes);

    const status=el('p','Consultando noticias y fuentes…','news-analysis-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    const metrics=el('div',undefined,'news-analysis-metrics'),toolbar=el('div',undefined,'news-analysis-toolbar'),mapButton=button('Ver resultados en el mapa','news-analysis-map-button');
    mapButton.disabled=true;mapButton.hidden=!host?.onMap;
    const tabs=el('div',undefined,'news-analysis-tabs');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Presentación de resultados');
    const ranked=button('Temas relacionados'),flat=button('Todas las noticias');ranked.setAttribute('aria-pressed','true');flat.setAttribute('aria-pressed','false');tabs.append(ranked,flat);
    const sort=el('select');sort.setAttribute('aria-label','Orden de las noticias');
    sort.append(option('coverage','Mayor cobertura entre medios'),option('recent','Más recientes'),option('activity','Más actividad en 6 horas'));
    toolbar.append(tabs,sort,mapButton);
    const history=el('p',undefined,'news-analysis-history');history.hidden=true;
    const broader=link('Ampliar esta búsqueda en Google News ↗','https://news.google.com/');broader.classList.add('news-analysis-broader');broader.hidden=true;
    const results=el('div',undefined,'news-analysis-results'),more=button('Mostrar más resultados','news-analysis-more');more.hidden=true;
    const methodology=el('details',undefined,'news-analysis-method');methodology.append(el('summary','Fuentes, cobertura y método'));const method=el('div');methodology.append(method);
    content.append(form,status,metrics,toolbar,history,broader,results,more,methodology);

    let payload:Props|undefined,version=0,view:'groups'|'articles'='groups',limit=30,mapMode=false,request:AbortController|undefined;
    let visibleArticles:Props[]=[],visibleMap:GeoJSON.FeatureCollection=EMPTY_MAP;
    const activeTopics=()=>[...topicBoxes].filter(([,input])=>input.checked).map(([id])=>id);
    const updateThemeSummary=()=>{const count=activeTopics().length;themeSummary.textContent=restriction.checked?`Temas · ${count} de ${NEWS_TOPICS.length} seleccionados`:'Temas · sin restricción temática';topicNote.textContent=restriction.checked&&!count?'Filtro activo sin temas seleccionados.':'Clasificación temática automática.';};
    updateThemeSummary();
    const markPending=()=>{updateThemeSummary();if(payload)status.textContent='Filtros pendientes de aplicar.';};
    restriction.onchange=markPending;for(const input of topicBoxes.values())input.onchange=markPending;
    intel.onclick=()=>{restriction.checked=true;for(const [id,input] of topicBoxes)input.checked=INTELLIGENCE_TOPICS.includes(id as typeof INTELLIGENCE_TOPICS[number]);markPending();void load();};
    all.onclick=()=>{restriction.checked=true;for(const input of topicBoxes.values())input.checked=true;markPending();};
    none.onclick=()=>{restriction.checked=true;for(const input of topicBoxes.values())input.checked=false;markPending();};

    const articleCard=(article:Props)=>{
      const card=el('article',undefined,'news-analysis-article'),meta=el('div',undefined,'news-analysis-article-meta');
      meta.append(el('strong',String(article.publisher||'Medio publicado')),el('span',dateLabel(article)));
      const headline=button(title(article),'news-analysis-headline');headline.onclick=()=>onRead(article);
      card.append(meta,headline);
      if(article.summary)card.append(el('p',String(article.summary),'news-analysis-excerpt'));
      const places=locations(article),geo=el('p',undefined,'news-analysis-location');
      const labels=[...new Set(places.map((item:Props)=>String(item.name||item.country||'Ubicación de referencia')))];
      geo.textContent=labels.length?`⌖ ${labels.slice(0,3).join(' · ')}${labels.length>3?` · +${labels.length-3}`:''} · ubicación aproximada`:'Sin localización identificada';card.append(geo);
      const names=topicNames(article.topics);if(names.length)card.append(el('p',names.join(' · '),'news-analysis-article-topics'));
      if(article.date_kind==='observed')card.append(el('p','GDELT publica la fecha del registro; el medio no aporta aquí la fecha del artículo.','news-analysis-date-note'));
      const actions=el('div',undefined,'news-analysis-article-actions'),read=button('Leer noticia');read.onclick=()=>onRead(article);actions.append(read);
      if(host?.onLocate&&(places.length||article.location_status==='located')){const locate=button('Ubicar en el mapa');locate.onclick=()=>{host.onLocate?.(article);setMapMode(true);};actions.append(locate);}
      actions.append(link('Fuente original ↗',article.source_url));card.append(actions);return card;
    };
    const publishMap=()=>host?.onMap?.(visibleMap,visibleArticles);
    const setMapMode=(enabled:boolean)=>{mapMode=enabled;content.classList.toggle('news-analysis-map-mode',enabled);node.classList.toggle('news-analysis-compact',enabled);mapButton.textContent=enabled?'Volver al analizador':'Ver resultados en el mapa';mapButton.setAttribute('aria-expanded',String(!enabled));if(enabled)publishMap();};
    mapButton.onclick=()=>setMapMode(!mapMode);
    const fillFacets=(select:HTMLSelectElement,items:Props[],fallback:string)=>{
      const selected=select.value,previousLabel=select.selectedOptions[0]?.textContent||selected;
      select.replaceChildren(option('',fallback));
      for(const item of items){const value=String(item.value??item.code??item.id??item.name??''),label=String(item.label??item.name??value);if(value)select.append(option(value,`${label}${typeof item.count==='number'?` (${item.count})`:''}`));}
      if(selected&&!Array.from(select.options).some(item=>item.value===selected))select.append(option(selected,previousLabel));select.value=selected;
    };
    const updateMethod=(data:Props)=>{
      const sources:Props[]=Array.isArray(data.sources)?data.sources:[];
      method.replaceChildren(el('p',String(data.method||'Agrupación orientativa de artículos relacionados según sus términos y cobertura.'),'detail-note'),el('p',String(data.coverage||''),'detail-note'),el('p','Las ubicaciones inferidas son referencias aproximadas, no coordenadas verificadas del acontecimiento. Una noticia puede mencionar varios lugares. La ausencia de ubicación no excluye una noticia de la búsqueda.','detail-note'));
      if(data.summary?.date_note)method.append(el('p',String(data.summary.date_note),'detail-note'));
      const sourceList=el('div',undefined,'news-analysis-sources');
      for(const item of sources){const row=el('p');row.append(link(String(item.name||'Fuente'),item.url),el('span',({ready:'Disponible',stale:'Datos anteriores',unavailable:'No disponible'} as Record<string,string>)[item.state]||String(item.state||'Consultada')));if(item.note)row.append(el('small',String(item.note)));sourceList.append(row);}
      method.append(sourceList);history.hidden=!data.history_partial;
      history.textContent=data.history_partial?`Historial parcial: la recolección local comenzó${data.history_started_at?' el '+date(data.history_started_at):' recientemente'}. Se muestran los artículos del período que aportan las fuentes; el archivo anterior puede estar incompleto.`:'';
    };

    const render=()=>{
      if(!payload)return;
      const allArticles:Props[]=uniqueArticles(Array.isArray(payload.articles)?payload.articles:(payload.groups||[]).flatMap((group:Props)=>group.articles||[]));
      const map:GeoJSON.FeatureCollection=payload.map?.type==='FeatureCollection'?payload.map:EMPTY_MAP;
      const locatedIds=new Set(map.features.map(feature=>String(feature.properties?.id)));
      const isLocated=(article:Props)=>article.location_status==='located'||locations(article).length>0||locatedIds.has(String(article.id));
      visibleArticles=allArticles.filter(article=>(!publisher.value||article.publisher===publisher.value)&&(position.value!=='unlocated'||!isLocated(article))&&(position.value!=='located'||isLocated(article)));
      const visibleIds=new Set(visibleArticles.map(article=>String(article.id))),visibleUrls=new Set(visibleArticles.map(article=>key(article)));
      visibleMap={...map,features:map.features.filter(feature=>visibleIds.has(String(feature.properties?.id))||visibleUrls.has(String(feature.properties?.source_url)))};
      publishMap();mapButton.disabled=!mapMode&&!visibleMap.features.length;
      const ready=(payload.sources||[]).filter((source:Props)=>source.state==='ready').length,totalSources=(payload.sources||[]).length,located=visibleArticles.filter(isLocated).length;
      status.textContent=`${visibleArticles.length} ${visibleArticles.length===1?'noticia':'noticias'} · ${ready} de ${totalSources} fuentes disponibles${payload.updated_at?' · Consulta: '+date(payload.updated_at):''}`;
      metrics.replaceChildren();
      for(const [count,label] of [[visibleArticles.length,'Noticias encontradas'],[new Set(visibleArticles.map(family)).size,'Medios en resultados'],[located,'Noticias localizadas'],[visibleArticles.length-located,'Sin ubicación']] as const){const metric=el('div');metric.append(el('strong',String(count)),el('span',label));metrics.append(metric);}
      results.replaceChildren();more.hidden=true;
      ranked.setAttribute('aria-pressed',String(view==='groups'));flat.setAttribute('aria-pressed',String(view==='articles'));
      if(!visibleArticles.length){results.append(el('p','No hay noticias que coincidan con esta consulta.','news-analysis-empty'));return;}
      const byTime=(a:Props,b:Props)=>timestamp(b).localeCompare(timestamp(a));
      if(view==='articles'){
        const scores=new Map<string,number>();for(const group of payload.groups||[]){const members:Props[]=group.articles||[],score=sort.value==='activity'?members.filter(article=>{const age=Date.now()-Date.parse(timestamp(article));return age>=0&&age<21600000;}).length:new Set(members.map(family)).size;for(const article of members)scores.set(key(article),score);}
        const articles=[...visibleArticles].sort((a,b)=>(sort.value==='recent'?0:(scores.get(key(b))||0)-(scores.get(key(a))||0))||byTime(a,b));for(const article of articles.slice(0,limit))results.append(articleCard(article));more.hidden=articles.length<=limit;more.textContent=`Mostrar más noticias (${Math.min(limit,articles.length)} de ${articles.length})`;return;
      }
      const now=Date.now(),visibleByKey=new Map(visibleArticles.map(article=>[key(article),article]));
      const rawGroups:Props[]=Array.isArray(payload.groups)?payload.groups:visibleArticles.map(article=>({title:title(article),articles:[article]}));
      const groups=rawGroups.map(group=>{
        const articles=uniqueArticles((group.articles||[]).map((article:Props)=>visibleByKey.get(key(article))).filter(Boolean)),publishers=[...new Set(articles.map(article=>article.publisher))];
        return {...group,title:String(group.title||''),articles,publishers,publisher_count:new Set(articles.map(family)).size,article_count:articles.length,latest_at:articles.map(timestamp).sort().at(-1)||'',last_6h:articles.filter(article=>{const age=now-Date.parse(timestamp(article));return age>=0&&age<21600000;}).length};
      }).filter(group=>group.article_count);
      groups.sort((a,b)=>sort.value==='recent'?b.latest_at.localeCompare(a.latest_at):(sort.value==='activity'?b.last_6h-a.last_6h:b.publisher_count-a.publisher_count)||b.article_count-a.article_count||b.latest_at.localeCompare(a.latest_at));
      for(const [index,group] of groups.slice(0,limit).entries()){
        const card=el('section',undefined,'news-analysis-group'),heading=el('div',undefined,'news-analysis-group-heading');
        heading.append(el('span',String(index+1).padStart(2,'0'),'news-analysis-rank'),el('h3',String(group.title||title(group.articles[0]))));
        const groupMetrics=el('p',`${group.publisher_count} ${group.publisher_count===1?'medio':'medios'} · ${group.article_count} ${group.article_count===1?'noticia':'noticias'} · ${group.last_6h} en las últimas 6 h`,'news-analysis-group-metrics');
        const coverage=el('meter');coverage.min=0;coverage.max=Math.max(...groups.map(item=>item.publisher_count),1);coverage.value=group.publisher_count;coverage.setAttribute('aria-label','Cobertura entre medios de '+String(group.title));
        card.append(heading,groupMetrics,coverage,el('p',group.publishers.join(' · '),'news-analysis-publishers'));
        const related=el('details',undefined,'news-analysis-related'),summary=el('summary',`Ver ${group.article_count} ${group.article_count===1?'noticia relacionada':'noticias relacionadas'}`);related.append(summary);
        const articles=el('div',undefined,'news-analysis-related-list');related.append(articles);let built=false;
        related.addEventListener('toggle',()=>{if(related.open&&!built){built=true;for(const article of [...group.articles].sort(byTime))articles.append(articleCard(article));}});
        card.append(related);results.append(card);
      }
      more.hidden=groups.length<=limit;more.textContent=`Mostrar más temas (${Math.min(limit,groups.length)} de ${groups.length})`;
    };
    const load=async()=>{
      const active=++version;request?.abort();request=new AbortController();const current=request;
      const abort=()=>current.abort();signal.addEventListener('abort',abort,{once:true});submit.disabled=true;status.textContent='Consultando noticias y fuentes…';status.classList.remove('error');results.setAttribute('aria-busy','true');
      const requestedTopics=activeTopics(),requestedRestriction=restriction.checked;
      const params=new URLSearchParams({hours:period.value});if(search.value.trim())params.set('q',search.value.trim());if(country.value)params.set('country',country.value);if(requestedRestriction)params.set('topics',requestedTopics.join(','));if(position.value==='located')params.set('located_only','true');
      broader.hidden=!search.value.trim();if(!broader.hidden)broader.href='https://news.google.com/search?'+new URLSearchParams({q:search.value.trim(),hl:'es-419',gl:'AR',ceid:'AR:es-419'}).toString();
      try{
        const response=await fetch('/api/news/analysis?'+params.toString(),{signal:current.signal});let data:Props;try{data=await response.json();}catch{throw Error('El servidor no devolvió una respuesta válida.');}
        if(!response.ok)throw Error(typeof data.detail==='string'?data.detail:'No se pudo consultar el analizador de noticias.');if(signal.aborted||active!==version)return;
        payload=data;limit=30;fillFacets(country,data.facets?.countries||[],'Todos los países');fillFacets(publisher,data.facets?.publishers||[],'Todos los medios');updateMethod(data);render();host?.onFilters?.(requestedTopics,requestedRestriction);
      }catch(error){if(!signal.aborted&&!current.signal.aborted&&active===version){status.classList.add('error');status.textContent=(error instanceof Error?error.message:'No se pudo consultar el analizador.')+(payload?' Se conservan los resultados de la consulta anterior.':'');}}
      finally{signal.removeEventListener('abort',abort);if(active===version){submit.disabled=false;results.removeAttribute('aria-busy');}}
    };
    form.onsubmit=event=>{event.preventDefault();void load();};period.onchange=()=>void load();country.onchange=()=>void load();
    position.onchange=()=>void load();publisher.onchange=()=>{limit=30;render();};sort.onchange=()=>{limit=30;render();};
    ranked.onclick=()=>{view='groups';limit=30;render();};flat.onclick=()=>{view='articles';limit=30;render();};more.onclick=()=>{limit+=30;render();};
    signal.addEventListener('abort',()=>{request?.abort();host?.onClose?.();},{once:true});void load();
  });
}
