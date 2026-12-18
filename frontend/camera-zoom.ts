// Digital zoom is local to the window. No camera control commands are sent.
export function cameraZoom(media:HTMLImageElement|HTMLVideoElement|HTMLIFrameElement,cleanup:(()=>void)[]){
  const frame=document.createElement('div'),view=document.createElement('div'),bar=document.createElement('div');
  frame.className='camera-frame';view.className='camera-viewport';bar.className='camera-zoom';
  media.replaceWith(frame);view.append(media);frame.append(view,bar);
  const controller=new AbortController(),signal=controller.signal;
  const points=new Map<number,{x:number;y:number}>();
  let scale=1,x=0,y=0;
  function button(symbol:string,label:string,action:()=>void){
    const b=document.createElement('button');b.type='button';b.title=label;b.setAttribute('aria-label',label);
    b.textContent=symbol;b.onclick=action;bar.append(b);return b;
  }
  const less=button('−','Reducir imagen',()=>zoom(scale/1.5));
  const reset=button('1×','Restablecer imagen',()=>zoom(1));
  const more=button('+','Ampliar imagen',()=>zoom(scale*1.5));
  const full=button('⛶','Pantalla completa',()=>{
    if(document.fullscreenElement===frame)void document.exitFullscreen();
    else if(frame.requestFullscreen)void frame.requestFullscreen().catch(()=>frame.classList.toggle('expanded'));
    else frame.classList.toggle('expanded');
  });
  const clamp=(v:number,max:number)=>Math.max(-max,Math.min(v,max));
  function paint(){
    const w=view.clientWidth,h=view.clientHeight;
    const ratio=media instanceof HTMLVideoElement?media.videoWidth/media.videoHeight:
      media instanceof HTMLImageElement?media.naturalWidth/media.naturalHeight:0;
    const width=ratio?Math.min(w,h*ratio):w,height=ratio?Math.min(h,w/ratio):h;
    x=clamp(x,Math.max(0,(width*scale-w)/2));y=clamp(y,Math.max(0,(height*scale-h)/2));
    media.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
    view.classList.toggle('magnified',scale>1);
    if(media instanceof HTMLVideoElement)media.controls=scale===1;
    reset.textContent=Number(scale.toFixed(2)).toLocaleString('es-AR')+'×';
    less.disabled=scale===1;more.disabled=scale===8;
  }
  function zoom(next:number,cx=0,cy=0){
    const before=scale;scale=Math.max(1,Math.min(8,next));
    x=cx+(x-cx)*scale/before;y=cy+(y-cy)*scale/before;paint();
  }
  view.tabIndex=0;view.setAttribute('aria-label','Zoom y desplazamiento de cámara');
  view.addEventListener('wheel',e=>{
    e.preventDefault();e.stopPropagation();const rect=view.getBoundingClientRect();
    zoom(scale*(e.deltaY<0?1.25:.8),e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2);
  },{passive:false});
  view.ondblclick=e=>{if(media instanceof HTMLVideoElement&&scale===1)return;e.preventDefault();zoom(scale===1?2:1);};
  view.onkeydown=e=>{
    if(e.target!==view)return;
    if(e.key==='+'||e.key==='=')zoom(scale*1.5);
    else if(e.key==='-')zoom(scale/1.5);
    else if(e.key==='0')zoom(1);
    else if(e.key.startsWith('Arrow')){
      x+=e.key==='ArrowLeft'?32:e.key==='ArrowRight'?-32:0;
      y+=e.key==='ArrowUp'?32:e.key==='ArrowDown'?-32:0;paint();
    }else return;
    e.preventDefault();e.stopPropagation();
  };
  view.ondragstart=()=>false;
  view.onpointerdown=e=>{
    if(e.button!==0||points.size>=2)return;
    if(media instanceof HTMLVideoElement&&scale===1&&e.clientY>view.getBoundingClientRect().bottom-52)return;
    points.set(e.pointerId,{x:e.clientX,y:e.clientY});view.setPointerCapture(e.pointerId);
  };
  view.onpointermove=e=>{
    const old=points.get(e.pointerId);if(!old)return;
    const dx=e.clientX-old.x,dy=e.clientY-old.y;
    const other=[...points.values()].find(p=>p!==old);
    if(other){
      const rect=view.getBoundingClientRect(),before=Math.hypot(old.x-other.x,old.y-other.y);
      if(before>4)zoom(scale*Math.hypot(e.clientX-other.x,e.clientY-other.y)/before,
        (old.x+other.x-rect.width)/2-rect.left,(old.y+other.y-rect.height)/2-rect.top);
    }
    x+=other?dx/2:dx;y+=other?dy/2:dy;paint();
    old.x=e.clientX;old.y=e.clientY;
  };
  view.onlostpointercapture=e=>points.delete(e.pointerId);
  if(media instanceof HTMLVideoElement){
    const play=button('▶','Reproducir o pausar',()=>{if(media.paused)void media.play().catch(()=>{});else media.pause();});
    media.addEventListener('play',()=>play.textContent='Ⅱ',{signal});
    media.addEventListener('pause',()=>play.textContent='▶',{signal});
  }
  document.addEventListener('fullscreenchange',()=>{full.textContent=document.fullscreenElement===frame?'↙':'⛶';paint();},{signal});
  const observer=new ResizeObserver(paint);observer.observe(view);
  media.addEventListener('load',paint,{signal});media.addEventListener('loadedmetadata',paint,{signal});paint();
  cleanup.push(()=>{controller.abort();observer.disconnect();frame.remove();});
  return bar;
}
