export function position(node:HTMLElement,left:number,top:number){node.style.left=Math.max(8,Math.min(left,innerWidth-node.offsetWidth-8))+'px';node.style.top=Math.max(8,Math.min(top,innerHeight-node.offsetHeight-8))+'px';node.style.setProperty('--window-top',node.style.top);}

export function draggable(node:HTMLElement,header:HTMLElement,raise:()=>void){
  let drag:{pointer:number;x:number;y:number;left:number;top:number}|undefined;
  header.onpointerdown=e=>{
    if(e.button!==0||(e.target as HTMLElement).closest('button,a'))return;
    e.preventDefault();raise();header.focus({preventScroll:true});
    drag={pointer:e.pointerId,x:e.clientX,y:e.clientY,left:node.offsetLeft,top:node.offsetTop};header.setPointerCapture(e.pointerId);node.classList.add('dragging');
  };
  header.onpointermove=e=>{if(drag&&e.pointerId===drag.pointer)position(node,drag.left+e.clientX-drag.x,drag.top+e.clientY-drag.y);};
  const endDrag=()=>{drag=undefined;node.classList.remove('dragging');};
  header.onpointerup=endDrag;header.onpointercancel=endDrag;header.onlostpointercapture=endDrag;
  header.onkeydown=e=>{if(e.target!==header)return;const offsets:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};const offset=offsets[e.key];if(offset){e.preventDefault();const step=e.shiftKey?30:10;position(node,node.offsetLeft+offset[0]*step,node.offsetTop+offset[1]*step);}};
}
