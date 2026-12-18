import {noteReceiver,receiverLabel} from './kiwi-health';
import {RadioVisual,wav} from './kiwi-visual';
import {element,button,numeric,field,filterPanel} from './kiwi-panel';
import {decoderDialogs} from './kiwi-decoder-dialogs';
import {viewport,spectrumNavigation} from './kiwi-navigation';

const MODES:Record<string,[number,number]> = {
  lsb:[-2700,-300],usb:[300,2700],am:[-5000,5000],amn:[-2500,2500],
  sam:[-5000,5000],cw:[300,900],cwn:[450,750],nbfm:[-5500,5500],
};

type Preset={frequency:number;mode:string;filters:ReturnType<ReturnType<typeof filterPanel>['snapshot']>};
type NearbyReceiver={id:string;name:string;location?:string;distance:number;free:number;latency?:number;
  state?:Parameters<typeof noteReceiver>[1];preset?:Preset};

export function mountKiwi(container:HTMLElement,id:string,station:string,operatorOnly:boolean,openNearby:(receiver:NearbyReceiver)=>void,url:string,preset?:Preset){
  const radio=element('div','','kiwi-studio'), top=element('div','','kiwi-top');
  const status=element('span',operatorOnly?'Solo visor del operador según el directorio. Conectar comprueba si cambió.':receiverLabel(id)??'Listo para conectar','kiwi-status');
  status.setAttribute('role','status');
  const signal=element('span','— dBm','kiwi-signal');
  const meter=element('span','','kiwi-meter');meter.setAttribute('aria-hidden','true');
  top.append(status,meter,signal);
  const tuning=element('form','','kiwi-tuning'), frequency=numeric(0,30000,7100,.001), mode=element('select');
  for(const name of Object.keys(MODES))mode.add(new Option(name.toUpperCase(),name));
  const step=element('select');
  for(const n of [.1,.5,1,5,9,10])step.add(new Option(n+' kHz',String(n)));
  step.value='1';
  const tune=element('button','Sintonizar','kiwi-primary');tune.type='submit';
  tuning.append(field('Frecuencia en kHz',frequency),field('Modo de recepción',mode),
                field('Paso',step),button('−',()=>nudge(-1)),button('+',()=>nudge(1)),tune);
  const shortcuts=element('div','','kiwi-shortcuts');
  for(const [label,hz,kind] of [['Onda media',1000,'am'],['40 m',7100,'lsb'],['20 m',14200,'usb'],['15 m',21200,'usb'],['10 m',28400,'usb']] as const){
    shortcuts.append(button(label,()=>{frequency.value=String(hz); mode.value=kind; setPassband(); retune();}));
  }
  const plots=element('div','','kiwi-plots');
  const visual=new RadioVisual(plots);
  const navigation=spectrumNavigation(plots,visual.axis,{
    move:moveView,home:()=>moveView(tuned,audioPlot?0:Number(zoom.value)),
    nudge:(direction,fine)=>nudge(direction,fine,true),
    click:value=>{
      if(audioPlot)filters.selectAudio(value,value);
      else{frequency.value=value.toFixed(3);retune(false);}
    },
    select:(a,b)=>audioPlot?filters.selectAudio(a,b):selectBand(a,b),
    level:f=>visual.level(f),palette:name=>visual.setPalette(name)
  });
  const filterBar=element('form','','kiwi-filter-bar');
  const from=numeric(0,30000,7097.3,.001),to=numeric(0,30000,7099.7,.001);
  const applyBand=element('button','Aplicar rango');applyBand.type='submit';
  filterBar.append(field('Escuchar desde (kHz)',from),field('Hasta (kHz)',to),applyBand);
  filterBar.onsubmit=e=>{e.preventDefault();selectBand(from.valueAsNumber,to.valueAsNumber,true);};
  const instruction='Clic para sintonizar · Arrastre para seleccionar el rango · Rueda para ampliar · Arrastre de escala para desplazar';
  const plotStatus=element('p','Cascada y espectro del receptor','kiwi-plot-note');
  const view=element('div','','kiwi-view');
  const rfView=button('Espectro RF',()=>chooseView(false));
  const audioView=button('Audio local',()=>chooseView(true));
  rfView.disabled=audioView.disabled=true;
  view.append(rfView,audioView);filterBar.append(view);
  const controls=element('div','','kiwi-controls');
  const connectButton=button('Conectar',()=>void connectOrDisconnect(),'kiwi-primary');
  const volume=element('input');volume.type='range';volume.value='60';
  const mute=button('Silenciar',()=>{muted=!muted;updateVolume();});
  const record=button('Grabar WAV',()=>{if(chunks)finishRecording();else startRecording();},'kiwi-record');
  record.disabled=true;
  const download=element('a','','kiwi-download');download.hidden=true;
  const native=element('a','Abrir KiwiSDR original','kiwi-native');
  native.target='_blank';native.rel='noopener noreferrer';
  const nativeURL=new URL(url);
  function syncNative(){
    nativeURL.searchParams.set('f',String(frequency.validity.valid?frequency.valueAsNumber:tuned)+mode.value);
    native.href=nativeURL.href;
  }
  native.onfocus=native.onclick=syncNative;
  controls.append(connectButton,field('Volumen',volume),mute,record,download,native);
  const recovery=element('div','','kiwi-recovery');
  const wait=button('Reintentar cada minuto (10 intentos)',()=>void connectOrDisconnect(true));
  const nearby=button('Buscar receptores cercanos con cupo',()=>void findNearby());
  const options=element('div','','kiwi-nearby');
  options.setAttribute('aria-live','polite');
  recovery.append(wait,nearby,options);recovery.hidden=!operatorOnly;wait.hidden=true;
  const controller=new AbortController();
  let search=0;
  async function findNearby(){
    const current=++search;
    nearby.disabled=true;options.setAttribute('aria-busy','true');options.textContent='Consultando cupos sin abrir audio…';
    try{
      const response=await fetch('/api/receivers/'+encodeURIComponent(id)+'/nearby?freq='+encodeURIComponent(tuned),{signal:controller.signal});
      if(!response.ok)throw Error();
      const {receivers}:{receivers:NearbyReceiver[]}=await response.json();
      if(current!==search)return;
      options.textContent=receivers.length?'Receptores con cupos disponibles.':'Ningún receptor consultado informó cupos disponibles.';
      for(const receiver of receivers){
        const label=(receiver.location||receiver.name)+' · '+receiver.distance+' km · '+receiver.free+(receiver.free===1?' libre':' libres');
        if(receiver.state)noteReceiver(receiver.id,receiver.state);
        const extra=receiver.state==='audio'?' · audio reciente':receiver.latency!=null?' · '+receiver.latency+' ms':'';
        options.append(button(label+extra,()=>{
          if(retryTimer!==undefined)disconnect('Espera cancelada al elegir otro receptor.');
          openNearby({...receiver,preset:{frequency:tuned,mode:mode.value,filters:filters.snapshot()}});
        }));
      }
    }catch{if(current===search)options.textContent='No se pudo comprobar la disponibilidad.';}
    finally{if(current===search){nearby.disabled=false;options.removeAttribute('aria-busy');}}
  }
  const decoders=decoderDialogs(station);
  const filters=filterPanel(()=>retune(false,true),factor=>{setPassband(factor);retune(false);},
    ()=>retune(),()=>{visual.clear();updateView();});
  const {low,high,gain,squelch,agc,blanker,zoom,floor,ceil,smoothing,peak}=filters;
  const main=element('div','','kiwi-main');
  const standby=element('div','Esperando señal','kiwi-standby');
  plots.append(standby);
  main.append(top,recovery,tuning,shortcuts,filterBar,plots,navigation.bar,plotStatus,controls,decoders.root);
  radio.append(main,filters.panel);container.append(radio);

  let tuningTimer:number|undefined;
  let socket:WebSocket|undefined,context:AudioContext|undefined,output:GainNode|undefined,rate=0;
  let analyser:AnalyserNode|undefined;
  const fft=new Float32Array(2048),binsAudio=new Uint8Array(1024);
  let audioPlot=false,preferAudio=false,hasRf=false,rfUnavailable=false,firstAudio=0,lastPlot=0;
  let audioCentre=0,audioZoom=0;
  let next=0, muted=false, bandwidth=30000, offset=0, tuned=7100, centre:number|null=null;
  let chunks:Int16Array[]|undefined,samples=0,recordRate=0,filename='',downloadUrl='';
  let lastSignal=0, downloaded=false;
  let retries=0,retryTimer:number|undefined,receiving=false;
  if(preset){
    tuned=preset.frequency;frequency.max=String(Math.max(30000,tuned));frequency.value=String(tuned);
    bandwidth=Number(frequency.max);mode.value=preset.mode;setPassband();filters.restore(preset.filters);
    updateBand();
  }
  syncNative();
  decoders.tune(tuned,mode.value);
  download.onclick=()=>{downloaded=true;};
  const nodes=new Set<AudioBufferSourceNode>();
  function updateVolume(){
    if(output)output.gain.value=muted?0:Number(volume.value)/100;
    mute.textContent=muted?'Activar audio':'Silenciar';
  }
  volume.oninput=updateVolume;
  function updateView(){
    if(!audioPlot&&!hasRf){navigation.setView();return;}
    const range=audioPlot?viewport(0,Math.min(6000,Math.floor(rate/2)),audioCentre,audioZoom,true):
      viewport(offset,bandwidth,centre??tuned,Number(zoom.value));
    visual.setView(range);
    navigation.setView(range);
  }
  function moveView(mid:number,level:number){
    if(audioPlot){
      audioCentre=mid;audioZoom=level;
    }else{
      const range=viewport(offset,bandwidth,mid,level);
      centre=(range.left+range.right)/2;
      zoom.value=String(range.zoom);filters.sync();
      scheduleTransmit();
    }
    updateView();
  }
  function chooseView(audio:boolean,manual=true){
    if(manual)preferAudio=audio;
    if(audioPlot!==audio)visual.clear();
    audioPlot=audio;
    rfView.setAttribute('aria-pressed',String(!audio));audioView.setAttribute('aria-pressed',String(audio));
    plotStatus.textContent=audio?
      (hasRf?'':'Sin cascada RF · ')+'Clic para quitar un tono · Arrastre para filtrar · Rueda para ampliar · Arrastre de escala para desplazar':
      hasRf?instruction:'Cascada y espectro del receptor';
    updateView();
  }
  chooseView(false,false);
  function drawAudio(now:number){
    if(!analyser||!context||now-lastPlot<50)return;
    lastPlot=now;
    analyser.getFloatFrequencyData(fft);
    const right=Math.min(6000,Math.floor(rate/2));
    const count=right*analyser.fftSize/context.sampleRate;
    for(let i=0;i<binsAudio.length;i++){
      const power=fft[Math.floor(count*i/binsAudio.length)];
      binsAudio[i]=Math.max(0,Math.min(255,Math.round(power+255)));
    }
    standby.hidden=true;
    const {highpass,lowpass,notch,cw}=filters.settings();
    visual.draw(binsAudio,{left:0,right,freq:notch,low:cw?cw-80:highpass,high:cw?cw+80:lowpass},
      -110,0,peak.checked,smoothing.valueAsNumber/100);
    navigation.refresh(-110,0);
  }
  function setPassband(factor=1){
    const [a,b]=MODES[mode.value];
    low.defaultValue=String(a);high.defaultValue=String(b);
    const width=Math.min(12000,Math.round((b-a)*factor));
    const start=mode.value==='lsb'?b-width:mode.value==='usb'?a:Math.round((a+b-width)/2);
    const bounded=Math.max(-6000,Math.min(6000-width,start));
    low.value=String(bounded);high.value=String(bounded+width);
  }
  function nudge(direction:number,fine=false,coalesce=false){
    const value=frequency.validity.valid?frequency.valueAsNumber:tuned;
    frequency.value=Math.max(offset,Math.min(offset+bandwidth,value+direction*(fine ? .01 : Number(step.value)))).toFixed(3);
    const outOfView=centre!==null&&Math.abs(frequency.valueAsNumber-centre)>bandwidth/2**(Number(zoom.value)+1);
    retune(outOfView,coalesce);
  }
  function transmit(){
    if(socket?.readyState!==WebSocket.OPEN)return;
    socket.send(JSON.stringify({freq:tuned,mode:mode.value,low:low.valueAsNumber,high:high.valueAsNumber,
      zoom:Number(zoom.value),centre,agc:agc.checked,gain:Number(gain.value),squelch:Number(squelch.value),blanker:blanker.checked}));
  }
  function updateBand(){
    decoders.tune(tuned,mode.value);
    for(const input of [from,to]){
      input.min=String(offset);input.max=String(offset+bandwidth);
    }
    if(document.activeElement!==from)from.value=(tuned+low.valueAsNumber/1000).toFixed(3);
    if(document.activeElement!==to)to.value=(tuned+high.valueAsNumber/1000).toFixed(3);
  }
  function selectBand(start:number,end:number,recentre=false){
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start){
      plotStatus.textContent='El límite superior debe superar al inferior.';return;
    }
    const left=Math.round(Math.max(offset,start)*1000), right=Math.round(Math.min(offset+bandwidth,end)*1000);
    if(left>=right||right-left>12000){
      plotStatus.textContent='El filtro admite hasta 12 kHz. Mayús + arrastre para ampliar la selección.';return;
    }
    // Choose a carrier within the receiver band. Keep USB/LSB on their matching side when possible.
    const carrier=mode.value==='usb'?Math.max(left-300,right-6000):
      mode.value==='lsb'?Math.min(right+300,left+6000):Math.round((left+right)/2);
    const bounded=Math.min(Math.round((offset+bandwidth)*1000),Math.max(Math.round(offset*1000),carrier));
    low.value=String(left-bounded);high.value=String(right-bounded);frequency.value=(bounded/1000).toFixed(3);
    from.value=(left/1000).toFixed(3);to.value=(right/1000).toFixed(3);
    chooseView(audioPlot,false);retune(recentre);
  }
  function retune(recentre=true,coalesce=false){
    filters.sync();
    if(!frequency.validity.valid||!low.validity.valid||!high.validity.valid||!(low.valueAsNumber<high.valueAsNumber)){
      status.textContent='Frecuencia o límites del filtro incorrectos.';return;
    }
    tuned=frequency.valueAsNumber;syncNative();
    if(recentre)centre=hasRf?tuned:null;
    updateBand();updateView();
    if(!coalesce){clearTimeout(tuningTimer);tuningTimer=undefined;transmit();}
    else scheduleTransmit();
  }
  function scheduleTransmit(){
    if(tuningTimer===undefined){
      tuningTimer=window.setTimeout(()=>{tuningTimer=undefined;transmit();},60);
    }
  }
  tuning.onsubmit=e=>{e.preventDefault();retune();};
  mode.onchange=()=>{setPassband();retune(false);};
  function startRecording(){
    if(!rate)return;
    chunks=[];samples=0;recordRate=rate;filters.filteredWav.disabled=true;
    filename=`kiwi-${id}-${tuned.toFixed(3)}kHz-${mode.value}-${new Date().toISOString().replaceAll(':','-')}.wav`;
    record.textContent='Detener grabación';record.setAttribute('aria-pressed','true');
  }
  function finishRecording(){
    if(!chunks)return;
    if(chunks.length){
      if(downloadUrl)URL.revokeObjectURL(downloadUrl);
      downloadUrl=URL.createObjectURL(wav(chunks,recordRate));downloaded=false;download.href=downloadUrl;download.download=filename;
      download.textContent='Descargar WAV';download.hidden=false;
    }
    filters.filteredWav.disabled=false;chunks=undefined;samples=0;record.textContent='Grabar WAV';record.setAttribute('aria-pressed','false');
  }
  function clearAudio(){
    for(const node of nodes){node.onended=null;try{node.stop();}catch{}node.disconnect();}
    nodes.clear();next=0;
  }
  function disconnect(message:string,closeSocket=true){
    status.classList.remove('kiwi-checking');
    clearTimeout(tuningTimer);tuningTimer=undefined;
    clearTimeout(retryTimer);retryTimer=undefined;retries=0;receiving=false;
    filters.setRate(0);decoders.setRate(0);radio.classList.remove('has-audio');
    meter.style.removeProperty('--level');standby.hidden=false;standby.textContent='Esperando señal';
    const old=socket;socket=undefined;
    if(closeSocket)old?.close();
    finishRecording();record.disabled=true;rate=0;
    clearAudio();void context?.close().catch(()=>{});context=undefined;output=undefined;analyser=undefined;
    preferAudio=hasRf=rfUnavailable=false;rfView.disabled=audioView.disabled=true;chooseView(false,false);
    connectButton.textContent='Conectar';status.textContent=message;signal.textContent='— dBm';
    plotStatus.textContent='Cascada y espectro del receptor';visual.clear();
  }
  function failed(message:string,retry=false){
    status.classList.remove('kiwi-checking');
    if(retry&&retries>0&&!receiving){
      const old=socket;socket=undefined;old?.close();rate=0;
      scheduleRetry(message);return;
    }
    disconnect(message);recovery.hidden=false;wait.hidden=!retry;
  }
  function scheduleRetry(message:string){
    status.textContent=message+' Próximo intento en un minuto. Quedan '+retries+'.';
    connectButton.textContent='Cancelar espera';
    retryTimer=window.setTimeout(()=>{retries--;startStream();},60000);
  }
  async function connectOrDisconnect(keepTrying=false){
    if(socket||context){disconnect('Desconectado');return;}
    if(!frequency.reportValidity()||!low.reportValidity()||!high.reportValidity()||low.valueAsNumber>=high.valueAsNumber)return;
    retune();
    search++;nearby.disabled=false;options.removeAttribute('aria-busy');recovery.hidden=true;options.replaceChildren();
    try{
      const audio=new AudioContext({latencyHint:'interactive'});
      context=audio;output=audio.createGain();output.connect(audio.destination);updateVolume();
      analyser=audio.createAnalyser();analyser.fftSize=4096;analyser.smoothingTimeConstant=0;
      analyser.connect(output);
      await audio.resume();
      if(context!==audio)return;
      if(keepTrying){retries=10;scheduleRetry('Esperando al receptor.');}
      else startStream();
    }catch{disconnect('No se pudo iniciar el audio del navegador.');}
  }
  async function startStream(){
    const active=context;
    if(!active)return;
    try{
      const target=new URL('/api/receivers/'+encodeURIComponent(id)+'/stream',process.env.NEXT_PUBLIC_ATLAS_API||location.origin);
      target.protocol=target.protocol==='https:'?'wss:':'ws:';
      status.classList.add('kiwi-checking');status.textContent='Conectando con KiwiSDR…';connectButton.textContent='Desconectar';visual.clear();
      const response=await fetch('/auth/radio?id='+encodeURIComponent(id),{cache:'no-store'});
      if(context!==active)return;
      if(response.status===401){location.replace('/login');return;}
      if(!response.ok)throw Error('No se pudo autorizar el receptor');
      const {ticket}=await response.json();
      if(context!==active)return;
      const ws=new WebSocket(target,['atlas',ticket]);socket=ws;ws.binaryType='arraybuffer';
      ws.onopen=()=>{if(socket===ws)transmit();};
      ws.onmessage=event=>{if(socket!==ws)return;
        if(typeof event.data==='string'){
          const message=JSON.parse(event.data);
          if(message.station)noteReceiver(id,message.station);
          if(message.error){
            failed(message.error,Boolean(message.retry));
            if(message.alternatives&&!recovery.hidden&&!nearby.disabled)void findNearby();
            return;
          }
          if(message.status)status.textContent=message.status;
          if(message.warning)plotStatus.textContent=message.warning;
          if(message.rate){
            if(rate&&rate!==message.rate)finishRecording();
            if(rate!==message.rate){
              rate=message.rate;filters.setRate(rate);
              if(audioPlot)updateView();
            }
          }
          if(message.freq!==undefined){
            offset=message.min;bandwidth=message.max-message.min;
            frequency.min=String(offset);frequency.max=String(message.max);
            if(tuningTimer===undefined){
              tuned=message.freq;
              if(document.activeElement!==frequency)frequency.value=String(tuned);
            }
            updateBand();updateView();
          }
          if(message.spectrum===false){
            hasRf=false;rfUnavailable=true;rfView.disabled=true;
            if(receiving)chooseView(true,false);
          }
        }else packet(event.data);
      };
      ws.onerror=()=>{if(socket===ws)failed('Falló la conexión con el servidor.',true);};
      ws.onclose=()=>{if(socket===ws)failed('Se cerró la conexión con el servidor.',true);};
    }catch{if(context===active)failed('No se pudo iniciar la conexión con el servidor.');}
  }
  function packet(raw:ArrayBuffer){
    const bytes=new Uint8Array(raw),frame=new DataView(raw);
    if(bytes[0]===87&&raw.byteLength===1040){
      if(!hasRf){
        hasRf=true;rfUnavailable=false;rfView.disabled=false;
        centre??=tuned;
        chooseView(preferAudio,false);
      }
      if(audioPlot)return;
      standby.hidden=true;
      const bins=frame.getUint32(4,true),actualZoom=frame.getUint32(8,true)&15;
      const left=offset+bins*bandwidth/(1024*2**14),right=left+bandwidth/2**actualZoom;
      const samples=bytes.subarray(16);
      filters.scaleRf(samples);
      const bottom=Number(floor.value),top=Math.max(bottom+8,Number(ceil.value));
      visual.draw(samples,{left,right,freq:tuned,low:low.valueAsNumber,high:high.valueAsNumber},
                  bottom,top,peak.checked,smoothing.valueAsNumber/100);
      navigation.refresh(bottom,top);
      return;
    }
    if(bytes[0]!==83||bytes[1]!==78||bytes[2]!==68||!context||!analyser||!rate||raw.byteLength<=10)return;
    if(!receiving){
      status.classList.remove('kiwi-checking');noteReceiver(id,'audio');radio.classList.add('has-audio');receiving=true;retries=0;record.disabled=false;status.textContent='Audio conectado';
      firstAudio=performance.now();audioView.disabled=false;
    }
    const now=performance.now();
    if(now-lastSignal>220){
      const dbm=frame.getUint16(8)*.1-127;
      signal.textContent=dbm.toFixed(1)+' dBm';lastSignal=now;
      meter.style.setProperty('--level',Math.max(0,Math.min(100,(dbm+127)*100/97))+'%');
    }
    const original=new Int16Array((raw.byteLength-10)>>1);
    for(let i=0;i<original.length;i++)original[i]=frame.getInt16(10+i*2,Boolean(bytes[3]&128));
    decoders.setRate(rate);
    decoders.push(original);
    const pcm=filters.process(original);
    if(chunks){
      chunks.push(filters.filteredWav.checked?pcm:original);samples+=pcm.length;
      record.textContent='■ '+Math.floor(samples/recordRate)+' s · Detener';
      if(samples>=recordRate*1800)finishRecording();
    }
    if(context.state!=='running')return;
    const buffer=context.createBuffer(1,pcm.length,rate), channel=buffer.getChannelData(0);
    pcm.forEach((sample,i)=>{channel[i]=sample/32768;});
    const source=context.createBufferSource();source.buffer=buffer;source.connect(analyser);
    if(next>context.currentTime+.65)clearAudio();
    if(next<context.currentTime)next=context.currentTime+.12;
    source.start(next);next+=buffer.duration;nodes.add(source);
    source.onended=()=>{nodes.delete(source);source.disconnect();};
    if(!hasRf&&!audioPlot&&(rfUnavailable||now-firstAudio>1000))chooseView(true,false);
    if(audioPlot)drawAudio(now);
  }
  return ()=>{
    controller.abort();
    decoders.destroy();
    finishRecording();
    if(downloadUrl){
      // Preserve audio when a receiver is closed before the download is clicked.
      if(!downloaded)download.click();const url=downloadUrl;setTimeout(()=>URL.revokeObjectURL(url),30000);
    }
    disconnect('Desconectado');
  };
}
