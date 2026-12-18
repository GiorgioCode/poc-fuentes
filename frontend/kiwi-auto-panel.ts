import {element,button,toggle} from './kiwi-panel';
import type {Signal} from './kiwi-auto';

export function autoPanel(){
  const root=element('div','','kiwi-auto');
  const enabled=toggle('Detección automática',true,root);
  const type=element('strong'),detail=element('span');
  const row=element('div','Tipo de señal · ');
  row.append(type,detail);
  const history=element('pre','','kiwi-auto-text');
  history.setAttribute('aria-label','Historial decodificado');
  let worker:Worker|undefined,rate=0,last='',failed=false;
  function clear(){
    last='';
    history.textContent='';
    history.hidden=true;
    erase.hidden=true;
  }
  const erase=button('Borrar historial',clear);
  root.append(erase,row,history);
  clear();

  function stop(){
    worker?.terminate();
    worker=undefined;
  }
  function reset(value:number){
    stop();
    rate=value;failed=false;
    type.textContent=!enabled.checked?'Desactivada':rate?'Analizando audio…':'Esperando audio';
    detail.textContent='';
  }
  function fail(){
    stop();failed=true;
    type.textContent='Detector no disponible';
    detail.textContent='';
  }
  enabled.onchange=()=>reset(rate);
  reset(0);
  function push(samples:Int16Array){
    if(!enabled.checked||failed||!rate)return;
    if(!worker){
      try{
        const current=worker=new Worker(new URL('./kiwi-auto-worker.ts',import.meta.url),{type:'module'});
        current.onerror=()=>{if(worker===current)fail();};
        current.onmessage=({data}:MessageEvent<{signal:Signal;text:string}>)=>{
          if(worker!==current)return;
          const {signal,text}=data;
          type.textContent=signal.name;
          detail.textContent=' · '+signal.detail;
          if(!text)return;
          const prefix=last===signal.name?'':(last?'\n':'')+'['+signal.name+'] ';
          const follow=history.scrollHeight-history.clientHeight-history.scrollTop<5;
          history.textContent=((history.textContent??'')+prefix+text).slice(-4096);
          last=signal.name;
          history.hidden=erase.hidden=false;
          if(follow)history.scrollTop=history.scrollHeight;
        };
      }catch{fail();return;}
    }
    worker.postMessage({rate,samples});
  }
  return {root,push,reset,clear,stop};
}
