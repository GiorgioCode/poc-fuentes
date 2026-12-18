import {autoPanel} from './kiwi-auto-panel';
import {AudioDecoder,type DecoderConfig} from './kiwi-decoders';
import {element,button,field,numeric,choice,toggle} from './kiwi-panel';
import {draggable,position} from './drag-window';

const visible=new Map<HTMLDialogElement,()=>void>();
export function closeTopDecoder(){
  const stop=Array.from(visible.values()).at(-1);
  stop?.();
  return !!stop;
}
window.addEventListener('resize',()=>{
  for(const dialog of visible.keys())position(dialog,dialog.offsetLeft,dialog.offsetTop);
});

export function decoderDialogs(station:string){
  const root=element('div','','kiwi-decoders');
  root.setAttribute('role','group');root.setAttribute('aria-label','Decodificadores');
  const auto=autoPanel();root.append(auto.root);
  root.append(element('span','Decodificadores'));
  let rate=0,tuning='';

  function create(kind:DecoderConfig['kind'],label:string,title:string){
    const opener=button(label,open);
    opener.setAttribute('aria-haspopup','dialog');
    opener.setAttribute('aria-expanded','false');
    const dialog=element('dialog','','kiwi-decoder');
    dialog.setAttribute('aria-modal','false');
    dialog.setAttribute('aria-label','Decodificador '+title);
    const header=element('div','','kiwi-decoder-head');
    const heading=element('h3',title);
    header.tabIndex=0;header.autofocus=true;
    header.setAttribute('aria-label','Mover decodificador '+title+' con las flechas o arrastrar');
    const close=button('×',stop,'icon-button');
    close.setAttribute('aria-label','Cerrar decodificador');close.title='Detener y cerrar (Esc)';
    const minimize=button('−',hide,'icon-button');
    minimize.setAttribute('aria-label','Minimizar');
    minimize.title='Minimizar y seguir decodificando';
    header.append(heading,minimize,close);
    const source=element('div','','kiwi-decoder-source');
    const channel=element('strong');
    source.append(channel,element('span',station));
    const params=element('div','','kiwi-decoder-params');
    const hint=element('p','','kiwi-tip');
    const status=element('span','','kiwi-decoder-state');
    const line=element('div','','kiwi-decoder-line');
    line.append(status);
    const text=element('div','','kiwi-decoded');
    text.setAttribute('role','log');text.setAttribute('aria-label','Texto decodificado');text.tabIndex=0;
    const clear=button('Borrar texto',()=>{text.textContent='';reset();});
    line.append(clear);
    dialog.append(header,source,params,hint,line,text);
    root.append(opener);

    let readConfig:()=>DecoderConfig;
    if(kind==='cw'){
      const tone=numeric(150,2000,600),wpm=numeric(5,40,20);
      params.append(field('Tono (Hz)',tone),field('Palabras/min',wpm));
      readConfig=()=>({kind,tone:tone.valueAsNumber,wpm:wpm.valueAsNumber});
      hint.hidden=true;
    }else if(kind==='rtty'){
      const mark=numeric(200,4000,2125),shift=choice({170:'170',425:'425',850:'850'});
      const baud=choice({slow:'45,45',fast:'50'});
      params.append(field('Tono bajo (Hz)',mark),field('Salto (Hz)',shift),field('Baudios',baud));
      const reverse=toggle('Invertir',false,params);
      readConfig=()=>({kind,mark:mark.valueAsNumber,baud:baud.value==='slow'?45.45:50,
        shift:Number(shift.value),reverse:reverse.checked});
      hint.textContent='La polaridad invertida puede producir texto ilegible.';
    }else{
      params.hidden=true;
      readConfig=()=>({kind:'dtmf'});
      hint.textContent='Cada par de tonos detectado se muestra como una tecla DTMF.';
    }
    let enabled=false,decoder:AudioDecoder|undefined;
    function reset(){
      decoder=undefined;
      if(!enabled)return;
      channel.textContent=tuning;
      const config=readConfig();
      const exceedsBand=rate&&((config.kind==='cw'&&config.tone>=rate/2)||
        (config.kind==='rtty'&&config.mark+config.shift>=rate/2));
      if(params.querySelector(':invalid'))status.textContent='Valores incorrectos';
      else if(exceedsBand)status.textContent='Tono fuera de banda';
      else if(!rate)status.textContent='Sin audio';
      else{
        status.textContent='Escuchando';
        decoder=new AudioDecoder(rate,config);
      }
      status.classList.toggle('listening',!!decoder);
      opener.dataset.state=decoder?'listening':'waiting';
      opener.title=title+' · '+status.textContent;
    }
    function raise(){
      if(!dialog.open)return;
      visible.delete(dialog);visible.set(dialog,stop);
      let z=10000;
      for(const node of visible.keys())node.style.zIndex=String(++z);
    }
    draggable(dialog,header,raise);
    dialog.onpointerdown=raise;dialog.addEventListener('focusin',raise);
    function open(){
      if(!enabled){enabled=true;reset();}
      if(dialog.open){raise();header.focus({preventScroll:true});return;}
      const count=visible.size;
      const left=root.closest('.source-window')?.getBoundingClientRect().left??0;
      if(!dialog.isConnected)document.body.append(dialog);
      dialog.show();
      opener.setAttribute('aria-expanded','true');
      if(!dialog.style.left){
        if(left>345)dialog.style.width=Math.min(left-22,435)+'px';
        const stagger=count%6*34;
        const y=innerHeight>=2*dialog.offsetHeight+100&&count===1?innerHeight-dialog.offsetHeight-10:88+stagger;
        position(dialog,12+(count>1?stagger:0),y);
      }else position(dialog,dialog.offsetLeft,dialog.offsetTop);
      raise();
      text.scrollTop=text.scrollHeight;
    }
    function hide(){
      visible.delete(dialog);
      opener.setAttribute('aria-expanded','false');
      const focused=dialog.contains(document.activeElement);
      dialog.close();
      if(focused)opener.focus({preventScroll:true});
    }
    function stop(){
      enabled=false;decoder=undefined;
      delete opener.dataset.state;opener.title=title;
      hide();
    }
    params.onchange=reset;
    dialog.oncancel=e=>{e.preventDefault();stop();};
    return {reset,destroy(){stop();dialog.remove();},push(samples:Int16Array){
      const result=decoder?.push(samples);
      if(!result)return;
      const follow=text.scrollHeight-text.clientHeight-text.scrollTop<5;
      text.textContent=((text.textContent??'')+result).slice(-4096);
      if(dialog.open&&follow)text.scrollTop=text.scrollHeight;
    }};
  }

  const dialogs=[create('cw','Morse CW','Morse · CW'),create('rtty','RTTY','RTTY · ITA2'),create('dtmf','DTMF','DTMF')];
  function setRate(value:number){
    if(rate===value)return;
    rate=value;auto.reset(rate);
    for(const dialog of dialogs)dialog.reset();
  }
  return {root,setRate,
    tune(freq:number,mode:string){
      const next=freq.toLocaleString('es-AR',{maximumFractionDigits:3})+' kHz · '+mode.toUpperCase();
      if(tuning===next)return;
      tuning=next;auto.reset(rate);auto.clear();
      for(const dialog of dialogs)dialog.reset();
    },
    push(samples:Int16Array){auto.push(samples);for(const dialog of dialogs)dialog.push(samples);},
    destroy(){auto.stop();for(const dialog of dialogs)dialog.destroy();}
  };
}
