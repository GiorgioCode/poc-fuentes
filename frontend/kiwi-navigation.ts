import {button,element,choice} from './kiwi-panel';
import {palettes,type Palette} from './kiwi-palettes';

export type Range={left:number;right:number};
export type View=Range & {zoom:number;maxZoom:number;audio:boolean};
export function viewport(min:number,width:number,centre:number,level:number,audio=false):View{
  const maxZoom=audio?4:14;
  const zoom=Math.min(maxZoom,Math.max(0,level));
  const span=width/2**zoom;
  const left=Math.min(min+width-span,Math.max(min,centre-span/2));
  return {left,right:left+span,zoom,maxZoom,audio};
}
export function zoomAt(view:View,level:number,anchor:number){
  const zoom=Math.max(0,Math.min(view.maxZoom,level));
  const span=view.right-view.left;
  const centre=view.left+anchor*span+(.5-anchor)*span*2**(view.zoom-zoom);
  return {centre,zoom};
}

type Actions={
  move:(centre:number,zoom:number)=>void;
  home:()=>void;
  nudge:(direction:number,fine:boolean)=>void;
  click:(frequency:number)=>void;
  select:(left:number,right:number)=>void;
  level:(fraction:number)=>number|undefined;
  palette:(name:Palette)=>void;
};
const rf=new Intl.NumberFormat('es-AR',{maximumFractionDigits:3,minimumFractionDigits:3});
const hz=new Intl.NumberFormat('es-AR',{maximumFractionDigits:0});
const short=new Intl.NumberFormat('es-AR',{maximumFractionDigits:2});
function format(value:number,audio:boolean){
  return audio?hz.format(value)+' Hz':rf.format(value)+' kHz';
}
function widthLabel(width:number,audio:boolean){
  if(audio||width<1)return hz.format(width*(audio?1:1000))+' Hz';
  return width>=1000?short.format(width/1000)+' MHz':short.format(width)+' kHz';
}

export function spectrumNavigation(plots:HTMLElement,axis:HTMLElement,actions:Actions){
  const bar=element('div','','kiwi-nav');
  const controls=element('div','','kiwi-zoom');
  const width=element('span');
  const minus=button('−',()=>zoom(-1)),plus=button('+',()=>zoom(1));
  minus.setAttribute('aria-label','Alejar espectro');plus.setAttribute('aria-label','Acercar espectro');
  width.title='Ancho visible';
  const home=button('Centrar',actions.home);
  controls.append(minus,width,plus);
  const legend=element('div','','kiwi-legend');
  const floor=element('span'),ceiling=element('span'),colors=element('i');
  legend.append(floor,colors,ceiling);
  const palette=choice(Object.fromEntries(Object.entries(palettes).map(([key,p])=>[key,p.label])));
  palette.setAttribute('aria-label','Paleta del espectro');
  function setPalette(){
    const key=palette.value as Palette;
    colors.style.background='linear-gradient(to right,'+palettes[key].colors.join(',')+')';
    actions.palette(key);
  }
  palette.onchange=setPalette;setPalette();
  bar.append(controls,home,legend,palette);
  const cross=element('div','','kiwi-crosshair'),readout=element('span','','kiwi-readout-tip');
  const selection=element('div','','kiwi-selection');
  cross.hidden=selection.hidden=true;
  cross.append(readout);plots.append(selection,cross);
  axis.tabIndex=0;
  axis.setAttribute('role','group');
  axis.setAttribute('aria-label','Escala de frecuencias');
  type Drag={id:number;start:number;view:View;mode:'pan'|'zoom'|'select';moved:boolean};
  let drag:Drag|undefined,view:View|undefined,hover:number|undefined;
  let wheelSum=0,lastWheel=0,wheelMode='';
  function position(x:number){
    const rect=axis.getBoundingClientRect();
    return Math.max(0,Math.min(1,(x-rect.left)/rect.width));
  }
  function at(fraction:number,range:Range){
    return range.left+(range.right-range.left)*fraction;
  }
  function updateCursor(){
    if(!view||hover===undefined){cross.hidden=true;return;}
    cross.hidden=false;cross.style.left=hover*100+'%';
    readout.classList.toggle('align-left',hover>.5);
    if(drag?.moved&&drag.mode!=='pan'){
      const span=Math.abs(hover-drag.start)*(drag.view.right-drag.view.left);
      const tooWide=!view.audio&&drag.mode==='select'&&span>12;
      readout.textContent=(drag.mode==='zoom'?'Zoom · ':tooWide?'Máx. 12 kHz · ':'Filtro · ')+widthLabel(span,view.audio);
      selection.classList.toggle('invalid',tooWide);
    }else{
      const level=actions.level(hover);
      readout.textContent=format(at(hover,view),view.audio)+(level===undefined?'':' · '+level+(view.audio?' dBFS':' dB'));
    }
  }
  function zoom(delta:number,anchor=.5){
    if(!view)return;
    const target=zoomAt(view,view.zoom+delta,anchor);
    if(target.zoom!==view.zoom)actions.move(target.centre,target.zoom);
  }
  function pan(range:View,fraction:number){
    actions.move(at(.5+fraction,range),range.zoom);
  }
  function finish(){
    const id=drag?.id;
    drag=undefined;selection.hidden=true;plots.classList.remove('panning');
    if(id!==undefined&&plots.hasPointerCapture(id))plots.releasePointerCapture(id);
  }
  plots.onpointerdown=e=>{
    if(!view||drag||e.button>1)return;
    const mode=e.button===1||axis.contains(e.target as Node)?'pan':e.shiftKey?'zoom':'select';
    if(mode==='pan'){e.preventDefault();plots.classList.add('panning');}
    drag={id:e.pointerId,start:position(e.clientX),view,mode,moved:false};
    plots.setPointerCapture(e.pointerId);
  };
  plots.onpointermove=e=>{
    if(!view||(drag&&e.pointerId!==drag.id))return;
    hover=position(e.clientX);
    if(drag){
      drag.moved ||= Math.abs(hover-drag.start)*axis.clientWidth>=4;
      if(drag.moved){
        if(drag.mode==='pan')pan(drag.view,drag.start-hover);
        else{
          selection.hidden=false;
          selection.classList.toggle('zoom',drag.mode==='zoom');
          selection.style.left=Math.min(hover,drag.start)*100+'%';
          selection.style.width=Math.abs(hover-drag.start)*100+'%';
        }
      }
    }
    updateCursor();
  };
  plots.onpointerup=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    const {view:startView,start,mode,moved}=drag;
    const end=position(e.clientX);
    finish();
    if(mode!=='pan'){
      const a=at(Math.min(start,end),startView),b=at(Math.max(start,end),startView);
      if(!moved&&mode==='select')actions.click(at(end,startView));
      else if(!moved)zoom(1,end);
      else if(mode==='zoom'&&b>a){
        const zoom=Math.floor(startView.zoom-Math.log2(Math.abs(end-start)));
        actions.move((a+b)/2,Math.min(startView.maxZoom,zoom));
      }else if(b>a)actions.select(a,b);
    }
    hover=e.pointerType==='touch'?undefined:end;updateCursor();
  };
  plots.onpointerleave=()=>{if(!drag){hover=undefined;updateCursor();}};
  plots.onlostpointercapture=e=>{
    if(drag?.id===e.pointerId){finish();hover=undefined;updateCursor();}
  };
  plots.addEventListener('wheel',e=>{
    if(!view||e.ctrlKey||e.metaKey||drag)return;
    const horizontal=Math.abs(e.deltaX)>Math.abs(e.deltaY)&&!e.shiftKey;
    const units=e.deltaMode===1?32:e.deltaMode===2?100:1;
    const delta=(horizontal?e.deltaX:e.deltaY||e.deltaX)*units;
    if(!delta)return;
    e.preventDefault();
    hover=position(e.clientX);
    if(horizontal){pan(view,delta/axis.clientWidth);return;}
    const tune=!view.audio&&axis.contains(e.target as Node);
    const mode=tune?(e.shiftKey?'fine':'tune'):'zoom';
    if(e.timeStamp-lastWheel>180||mode!==wheelMode||delta*wheelSum<0)wheelSum=0;
    lastWheel=e.timeStamp;wheelMode=mode;
    // Accumulate small trackpad movements. A large mouse detent counts once.
    wheelSum+=delta;
    if(Math.abs(wheelSum)<40&&e.deltaMode===0)return;
    const direction=-Math.sign(wheelSum);wheelSum=0;
    if(tune)actions.nudge(direction,e.shiftKey);else zoom(direction,hover);
    updateCursor();
  },{passive:false});
  axis.onkeydown=e=>{
    if(!view)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')pan(view,e.key==='ArrowLeft'?-.2:.2);
    else if(e.key==='+'||e.key==='=')zoom(1);
    else if(e.key==='-')zoom(-1);
    else if(e.key==='Home')actions.home();
    else return;
    e.preventDefault();
  };
  function setView(next?:View){
    if(!next||next.audio!==view?.audio){finish();hover=undefined;wheelSum=0;}
    view=next;
    home.disabled=!view;
    minus.disabled=!view||view.zoom===0;plus.disabled=!view||view.zoom===view.maxZoom;
    home.textContent=view?.audio?'Vista completa':'Centrar';
    width.textContent=view?widthLabel(view.right-view.left,view.audio):'—';
    if(!view){axis.replaceChildren();floor.textContent=ceiling.textContent='—';}
    else{
      axis.title=view.audio?'Arrastre para desplazar · Rueda para ampliar':
        'Arrastre para desplazar · Rueda para sintonizar · Mayús + rueda para pasos de 10 Hz';
      const current=view;
      axis.replaceChildren(...[0,.25,.5,.75,1].map(f=>{
        const value=at(f,current);
        const formatter=current.audio?hz:current.zoom>=11?rf:short;
        return element('span',formatter.format(value));
      }));
    }
    updateCursor();
  }
  setView();
  return {bar,setView,refresh(min:number,max:number){
    const suffix=view?.audio?' dBFS':' dB';
    if(floor.textContent!==String(min))floor.textContent=String(min);
    if(ceiling.textContent!==max+suffix)ceiling.textContent=max+suffix;
    updateCursor();
  }};
}
