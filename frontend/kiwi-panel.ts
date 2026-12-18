import {AudioFilters,flat,type AudioSettings} from './kiwi-dsp';

export function element<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''){
  const node=document.createElement(tag);node.className=className;if(text)node.textContent=text;return node;
}
export function button(text:string,fn:()=>void,className=''){
  const b=element('button',text,className);b.type='button';b.onclick=fn;return b;
}
export function numeric(min:number,max:number,value:number,step=1){
  const input=element('input');input.type='number';input.required=true;
  input.min=String(min);input.max=String(max);input.value=String(value);input.step=String(step);return input;
}
export function field(label:string,input:HTMLElement){
  const wrapper=element('label',label);input.setAttribute('aria-label',label);wrapper.append(input);return wrapper;
}
export function choice(options:Record<string,string>){
  const select=element('select');
  for(const [key,name] of Object.entries(options))select.add(new Option(name,key));
  return select;
}
export function toggle(label:string,value:boolean,wrapper:HTMLElement){
  const input=element('input');input.type='checkbox';input.checked=value;
  const row=field(label,input);row.className='kiwi-switch';wrapper.append(row);
  return input;
}

function knob(parent:HTMLElement,label:string,name:string,input:HTMLInputElement,unit='',step=1){
  const root=element('div','','kiwi-knob');
  const face=element('div','','kiwi-dial');
  face.tabIndex=0;face.setAttribute('role','slider');face.setAttribute('aria-label',name);
  face.title='Arrastre vertical. Mayús para ajuste fino. Doble clic para restablecer.';
  face.append(element('span','','kiwi-dial-cap'));
  const readout=element('div','','kiwi-readout');
  input.setAttribute('aria-label',name);readout.append(input,element('span',unit));
  root.append(element('span',label,'kiwi-knob-name'),face,readout);parent.append(root);
  // Both cutoff dials use the same fixed scale even though each limits the other.
  const start=Number(input.min),end=Number(input.max);
  input.defaultValue=input.value;
  let last=input.valueAsNumber;
  function sync(){
    const value=input.valueAsNumber;
    if(!Number.isFinite(value))return;
    last=value;
    const angle=270*(value-start)/(end-start);
    face.style.setProperty('--arc',angle+'deg');
    face.setAttribute('aria-valuenow',String(value));
    face.setAttribute('aria-valuetext',(value+' '+unit).trim());
    face.setAttribute('aria-valuemin',input.min);face.setAttribute('aria-valuemax',input.max);
  }
  function set(value:number){
    const next=Math.min(Number(input.max),Math.max(Number(input.min),Math.round(value)));
    if(next===last&&input.valueAsNumber===next)return;
    input.value=String(next);
    input.dispatchEvent(new Event('change'));
  }
  input.addEventListener('change',()=>{
    input.value=String(Math.max(Number(input.min),Math.min(Number(input.max),
      Number.isFinite(input.valueAsNumber)?Math.round(input.valueAsNumber):last)));
    sync();
  });
  input.onkeydown=e=>{
    if(e.key==='Enter')input.blur();
    if(e.key==='Escape'){e.stopPropagation();input.value=String(last);input.blur();}
  };
  let drag:{pointer:number;x:number;y:number;value:number}|undefined;
  face.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    face.focus({preventScroll:true});face.setPointerCapture(e.pointerId);
    drag={pointer:e.pointerId,x:e.clientX,y:e.clientY,value:last};
  };
  face.onpointermove=e=>{
    if(!drag||drag.pointer!==e.pointerId)return;
    const delta=drag.y-e.clientY+e.clientX-drag.x;
    const speed=e.shiftKey?1:(end-start)/180;
    const increment=e.shiftKey?1:step;
    set(drag.value+Math.round(delta*speed/increment)*increment);
  };
  face.onlostpointercapture=()=>{drag=undefined;};
  face.ondblclick=()=>set(Number(input.defaultValue));
  face.onkeydown=e=>{
    const increment=e.shiftKey?1:step;
    const moves:Record<string,number>={ArrowUp:increment,ArrowRight:increment,ArrowLeft:-increment,
      ArrowDown:-increment,PageUp:10*step,PageDown:-10*step};
    if(e.key==='Home')set(Number(input.min));
    else if(e.key==='End')set(Number(input.max));
    else if(Object.hasOwn(moves,e.key))set(last+moves[e.key]);
    else return;
    e.preventDefault();
  };
  face.addEventListener('wheel',e=>{
    if(document.activeElement!==face)return;
    e.preventDefault();set(last-Math.sign(e.deltaY)*(e.shiftKey?1:step));
  },{passive:false});
  sync();
  return sync;
}

export function filterPanel(onTune:()=>void,onPreset:(factor:number)=>void,center:()=>void,clear:()=>void){
  const panel=element('aside','','kiwi-panel');
  panel.setAttribute('aria-label','Filtros y señal');
  const header=element('div','','kiwi-panel-head');
  const reset=button('↺ Restablecer',()=>resetSection());
  header.append(element('strong','Filtros y señal'),reset);
  const tabs=element('div','','kiwi-tabs');
  const pages=['Recepción','Audio','Espectro'].map(()=>element('div','','kiwi-page'));
  const [rf,audio,scope]=pages;
  let selected=0;
  function show(index:number){
    selected=index;
    pages.forEach((page,i)=>{
      page.hidden=i!==index;tabs.children[i].setAttribute('aria-pressed',String(i===index));
    });
    reset.title='Restablecer '+['recepción','audio','espectro'][index];
  }
  ['Recepción','Audio','Espectro'].forEach((name,i)=>tabs.append(button(name,()=>show(i))));
  panel.append(header,tabs,...pages);show(0);
  const syncs=new Map<HTMLInputElement,()=>void>();
  function addKnob(grid:HTMLElement,label:string,name:string,min:number,max:number,value:number,unit='',step=1){
    const input=numeric(min,max,value);
    syncs.set(input,knob(grid,label,name,input,unit,step));
    return input;
  }
  const rfGrid=element('div','','kiwi-knob-grid');
  const width=element('strong'), band=element('div','','kiwi-panel-summary');
  band.append(element('span','Ancho de banda'),width);
  const presets=element('div','','kiwi-width-presets');
  for(const [name,factor] of [['Estrecho',.6],['Normal',1],['Ancho',1.6]] as const){
    presets.append(button(name,()=>onPreset(factor)));
  }
  rf.append(band,presets,rfGrid);
  const low=addKnob(rfGrid,'Corte bajo','Filtro bajo (Hz)',-6000,6000,-2700,'Hz',10);
  const high=addKnob(rfGrid,'Corte alto','Filtro alto (Hz)',-6000,6000,-300,'Hz',10);
  const gain=addKnob(rfGrid,'Ganancia','Ganancia manual',0,120,50);
  const squelch=addKnob(rfGrid,'Silenciador','Silenciador RF',0,99,0);
  const agc=toggle('Ganancia automática (AGC)',true,rf);
  const blanker=toggle('Supresión de impulsos',false,rf);
  rf.append(element('p','Mover la ganancia activa el control manual.','kiwi-tip'));

  const profile=choice({flat:'Plano',voice:'Voz · 280–3000 Hz',music:'Radiodifusión · 60–5200 Hz',cw:'CW · 600 Hz',rtty:'RTTY · 1800–2500 Hz',custom:'Personalizado'});
  profile.lastElementChild!.setAttribute('disabled','');
  const audioGrid=element('div','','kiwi-knob-grid');
  audio.append(field('Perfil de audio',profile),audioGrid);
  const hp=addKnob(audioGrid,'Paso alto','Paso alto (Hz)',0,5999,0,'Hz',10);
  const lp=addKnob(audioGrid,'Paso bajo','Paso bajo (Hz)',1,6000,6000,'Hz',10);
  const notch=addKnob(audioGrid,'Rechazo','Frecuencia de rechazo (Hz)',20,5900,1000,'Hz',10);
  const q=addKnob(audioGrid,'Selectividad','Selectividad del rechazo',1,60,flat.q,'Q');
  const reject=toggle('Rechazo de tono (notch)',false,audio);
  const hum=choice({off:'Desactivado',ac50:'50 Hz',ac60:'60 Hz'});
  audio.append(field('Eliminar zumbido',hum));
  const filteredWav=toggle('Aplicar filtros al WAV',true,audio);
  let filters:AudioFilters|undefined,rate=0;
  function settings():AudioSettings{
    return {highpass:hp.valueAsNumber,lowpass:lp.valueAsNumber===Number(lp.max)&&rate?rate/2:lp.valueAsNumber,
      notch:reject.checked?notch.valueAsNumber:0,
      hum:hum.value==='ac50'?50:hum.value==='ac60'?60:0,q:q.valueAsNumber,cw:profile.value==='cw'?600:0};
  }
  function setRate(value:number){
    rate=value;
    const max=rate?Math.min(6000,Math.floor(rate/2)):6000;
    lp.max=String(max);notch.max=String(Math.min(5900,max-1));
    notch.value=String(Math.min(notch.valueAsNumber,Number(notch.max)));
    if(profile.value!=='custom')setProfile();
    else{
      lp.value=String(Math.min(lp.valueAsNumber,max));
      hp.value=String(Math.min(hp.valueAsNumber,lp.valueAsNumber-1));
    }
    sync();filters=rate?new AudioFilters(rate,settings()):undefined;
  }
  function setProfile(){
    const limits:Record<string,number[]>={flat:[0,6000],voice:[280,3000],music:[60,5200],cw:[0,6000],rtty:[1800,2500]};
    const [a,b]=limits[profile.value];
    hp.value=String(a);lp.value=String(Math.min(b,Number(lp.max)));
  }
  function updateAudio(){sync();filters?.configure(settings());}
  function selectAudio(left:number,right:number){
    show(1);
    if(left===right){
      notch.value=String(Math.min(Number(notch.max),Math.max(20,Math.round(left))));
      reject.checked=true;
    }else{
      profile.value='custom';
      hp.value=String(Math.floor(left));
      lp.value=String(Math.min(Number(lp.max),Math.ceil(right)));
    }
    updateAudio();
  }
  profile.onchange=()=>{setProfile();updateAudio();};
  hp.onchange=lp.onchange=()=>{profile.value='custom';updateAudio();};
  notch.onchange=q.onchange=()=>{reject.checked=true;updateAudio();};
  reject.onchange=hum.onchange=updateAudio;

  const scopeGrid=element('div','','kiwi-knob-grid');
  scope.append(scopeGrid);
  const zoom=addKnob(scopeGrid,'Zoom RF','Zoom RF',0,14,8);
  const smoothing=addKnob(scopeGrid,'Suavizado','Suavizado del espectro',0,95,68,'%');
  const floor=addKnob(scopeGrid,'Piso RF','Piso del espectro',-200,-55,-125,'dB');
  const ceil=addKnob(scopeGrid,'Techo RF','Techo del espectro',-192,0,-48,'dB');
  const autoScale=toggle('Escala RF automática',true,scope);
  const peak=toggle('Retener picos',false,scope);
  scope.append(button('Centrar en la frecuencia',center),button('Limpiar cascada',clear));
  scope.append(element('p','Mayús + arrastre amplía una zona. Sobre la escala RF, la rueda sintoniza por pasos y Mayús + rueda afina de a 10 Hz.','kiwi-tip'));
  let nextScale=0;
  function scaleRf(samples:Uint8Array){
    if(!autoScale.checked||document.activeElement===floor||document.activeElement===ceil)return;
    const now=performance.now();
    if(now<nextScale)return;
    nextScale=now+500;
    // Ignore outliers and keep small changes in the noise floor from moving the scale.
    const sorted=samples.slice().sort();
    const quiet=sorted[Math.floor(.125*sorted.length)]-255;
    const loud=sorted[Math.floor(.998*sorted.length)]-255;
    if(quiet===loud)return;
    const bottom=Math.max(-200,Math.min(-55,quiet-9));
    const top=Math.min(0,Math.max(bottom+38,loud+8));
    if(Math.abs(bottom-floor.valueAsNumber)<4&&Math.abs(top-ceil.valueAsNumber)<4)return;
    floor.value=String(bottom);ceil.value=String(top);
    syncScale();
  }
  const help=element('p','Arrastre vertical · Mayús para afinar','kiwi-dial-help');
  panel.append(help);
  function syncScale(){
    floor.max=String(Math.min(-55,ceil.valueAsNumber-8));
    ceil.min=String(floor.valueAsNumber+8);
    syncs.get(floor)!();syncs.get(ceil)!();
  }
  function sync(){
    low.max=String(high.valueAsNumber-1);high.min=String(low.valueAsNumber+1);
    hp.max=String(lp.valueAsNumber-1);lp.min=String(hp.valueAsNumber+1);
    width.textContent=(high.valueAsNumber-low.valueAsNumber).toLocaleString('es-AR')+' Hz';
    for(const [input,render] of syncs){
      if(input!==floor&&input!==ceil)render();
    }
    syncScale();
  }
  function resetSection(){
    if(selected===0){
      gain.value='50';squelch.value='0';agc.checked=true;blanker.checked=false;onPreset(1);
    }else if(selected===1){
      profile.value='flat';setProfile();notch.value='1000';q.value=String(flat.q);
      reject.checked=false;hum.value='off';updateAudio();
    }else{
      floor.value='-125';ceil.value='-48';zoom.value='8';smoothing.value='68';peak.checked=false;
      autoScale.checked=true;nextScale=0;
      clear();center();
    }
    sync();
  }
  for(const node of [low,high,gain,squelch,agc,blanker,zoom]){
    node.onchange=()=>{if(node===gain)agc.checked=false;onTune();};
  }
  floor.onchange=ceil.onchange=()=>{autoScale.checked=false;syncScale();};
  autoScale.onchange=()=>{nextScale=0;};
  sync();
  function snapshot(){
    return {low:low.value,high:high.value,gain:gain.value,squelch:squelch.value,agc:agc.checked,
      blanker:blanker.checked,zoom:zoom.value,profile:profile.value,hp:hp.value,lp:lp.value,
      notch:notch.value,q:q.value,reject:reject.checked,hum:hum.value,filteredWav:filteredWav.checked};
  }
  function restore(s:ReturnType<typeof snapshot>){
    low.value=s.low;high.value=s.high;gain.value=s.gain;squelch.value=s.squelch;
    agc.checked=s.agc;blanker.checked=s.blanker;zoom.value=s.zoom;profile.value=s.profile;
    hp.value=s.hp;lp.value=s.lp;notch.value=s.notch;q.value=s.q;reject.checked=s.reject;
    hum.value=s.hum;filteredWav.checked=s.filteredWav;sync();
  }
  return {snapshot,restore,panel,low,high,gain,squelch,agc,blanker,zoom,floor,ceil,smoothing,peak,sync,settings,selectAudio,scaleRf,
    setRate,filteredWav,process:(pcm:Int16Array)=>filters?.process(pcm)??pcm};
}
