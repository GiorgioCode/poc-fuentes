type Article={title:string;paragraphs:string[];language?:string;source_language?:string;provider?:string};
const languages=[['en','Inglés'],['es','Español'],['pt','Portugués'],['fr','Francés'],['de','Alemán'],['it','Italiano'],['ru','Ruso'],['uk','Ucraniano'],['ar','Árabe'],['zh','Chino'],['ja','Japonés'],['ko','Coreano'],['tr','Turco'],['fi','Finés'],['sv','Sueco'],['nl','Neerlandés'],['pl','Polaco'],['he','Hebreo'],['hi','Hindi']];
function el<K extends keyof HTMLElementTagNameMap>(tag:K,value?:string){const node=document.createElement(tag);if(value!==undefined)node.textContent=value;return node;}
export function translatedPageUrl(source:string){const url=new URL('https://translate.google.com/translate');url.search=new URLSearchParams({sl:'auto',tl:'es',u:source}).toString();return url.href;}
export function addNewsTranslation(content:HTMLElement,slot:HTMLElement,articlePath:string,original:Article,url:string,signal:AbortSignal,cleanup:(()=>void)[]){
  const controls=el('div');controls.className='news-translation-controls';
  const label=el('label','Idioma de origen'),source=el('select');source.setAttribute('aria-label','Idioma original de la noticia');
  const auto=el('option','Detectar automáticamente');auto.value='auto';source.append(auto);
  for(const [code,name] of languages){const option=el('option',name);option.value=code;source.append(option);}
  label.append(source);
  const translate=el('button','Traducir al español'),restore=el('button','Ver original'),cancel=el('button','Cancelar traducción'),status=el('p');
  restore.hidden=true;cancel.hidden=true;status.className='muted';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const external=el('a','Traducir página original');external.href=translatedPageUrl(url);external.target='_blank';external.rel='noopener noreferrer';external.className='external-link';
  const provider=el('p','Traducción automática al español. Se conserva el texto original.');provider.className='muted';
  const render=(article:Article)=>{const reader=el('article');reader.className='news-reader';reader.lang=article.language||'';reader.append(el('h1',article.title));for(const p of article.paragraphs)reader.append(el('p',p));slot.replaceChildren(reader);};
  let translated:Article|undefined,request:AbortController|undefined,busy=false;
  const stop=()=>request?.abort();cleanup.push(stop);
  const sync=()=>{translate.disabled=busy;source.disabled=busy;cancel.hidden=!busy;};
  const showOriginal=()=>{render(original);restore.hidden=true;status.textContent='Texto original';translate.textContent='Traducir al español';};
  const showTranslation=()=>{
    render(translated!);restore.hidden=false;translate.textContent='Ver traducción';
    const name=languages.find(([code])=>code===translated!.source_language)?.[1];
    status.textContent=translated!.source_language==='es'?'La noticia ya está en español.':'Traducción automática al español'+(name?' · Origen: '+name:'');
  };
  restore.onclick=showOriginal;source.onchange=()=>{translated=undefined;showOriginal();sync();};cancel.onclick=stop;
  signal.addEventListener('abort',stop,{once:true});
  translate.onclick=async()=>{
    if(translated){showTranslation();return;}
    request=new AbortController();const active=request;busy=true;sync();status.textContent='Traduciendo al español…';
    try{
      const response=await fetch(articlePath+'/translate?'+new URLSearchParams({source:source.value,target:'es'}),{method:'POST',signal:active.signal});
      let result:any;try{result=await response.json();}catch{throw Error('El servicio de traducción no respondió.');}
      if(!response.ok)throw Error(typeof result.detail==='string'?result.detail:'No se pudo traducir la noticia.');
      if(!result.title||result.language!=='es'||!Array.isArray(result.paragraphs)||result.paragraphs.length!==original.paragraphs.length||result.paragraphs.some((text:unknown)=>typeof text!=='string'||!text.trim()))throw Error('La traducción no llegó completa.');
      if(active.signal.aborted||signal.aborted)return;
      translated=result;showTranslation();
    }catch(error){if(!signal.aborted){status.textContent=active.signal.aborted?'Traducción cancelada. El original sigue disponible.':error instanceof Error?error.message:'No se pudo traducir.';}}
    finally{busy=false;if(!signal.aborted)sync();}
  };
  controls.append(label,translate,restore,cancel);content.insertBefore(controls,slot);content.insertBefore(status,slot);content.append(external,provider);sync();render(original);
}
