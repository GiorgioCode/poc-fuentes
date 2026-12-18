import {AudioDecoder,fraction,type DecoderConfig} from './kiwi-decoders';

type Detection={config:DecoderConfig;decoder:AudioDecoder;text:string};
type Result={config?:DecoderConfig;text:string};
const spacing=25;
const base=150;
const hopMs=4;

// A short sliding spectrum locates tones without assuming a particular receiver pitch.
// Return zero when no single sinusoid dominates the window.
function peak(frame:Float64Array,coefficients:Float64Array,power:Float64Array){
  let energy=0;
  for(const v of frame)energy+=v*v;
  if(energy<frame.length*16){power.fill(0);return 0;}
  let best=0;
  for(let i=0;i<coefficients.length;i++){
    power[i]=fraction(frame,coefficients[i],energy);
    if(power[i]>power[best])best=i;
  }
  if(power[best]<.52)return 0;
  const left=power[best-1]??0,right=power[best+1]??0;
  const adjustment=best&&best<power.length-1?(right-left)/(2*(2*power[best]-left-right)||1):0;
  return base+spacing*(best+adjustment);
}

function dominant(values:number[],exclude=0){
  const bins=new Map<number,number>();
  for(const hz of values){
    if(!hz||Math.abs(hz-exclude)<80)continue;
    const bin=Math.round(hz/spacing);
    bins.set(bin,(bins.get(bin)||0)+1);
  }
  let best=0,n=0;
  for(const [bin,count] of bins)if(count>n){best=bin*spacing;n=count;}
  let sum=0,count=0;
  for(const hz of values)if(hz&&Math.abs(hz-best)<30){sum+=hz;count++;}
  return {hz:count?Math.round(sum/count):0,count};
}

function median(numbers:number[]){
  const sorted=[...numbers].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}

// Fit keyed tone durations to the 1:3 Morse pattern. A steady carrier or a
// sequence with no consistent dot spacing must not produce text.
function morseConfig(peaks:number[],ms:number):DecoderConfig|undefined{
  const {hz,count}=dominant(peaks);
  if(!hz||hz>2000||count<18||dominant(peaks,hz).count>count*.12)return;
  const runs:number[]=[];
  let previous=false,start=0;
  for(let i=0;i<peaks.length;i++){
    const active=Math.abs(peaks[i]-hz)<30;
    if(active!==previous){
      if(previous||runs.length)runs.push((i-start)*ms);
      previous=active;start=i;
    }
  }
  if(runs.length<5||peaks.length-start>1000/ms)return;
  const marks=runs.filter((_,i)=>i%2===0);
  const short=runs.filter(n=>n>=22&&n<=260).sort((a,b)=>a-b);
  if(short.length<4)return;
  const unit=median(short.slice(0,Math.ceil(short.length*.55)));
  if(unit<25||unit>258)return;
  const fits=(n:number)=>Math.min(Math.abs(n/unit-1),Math.abs(n/unit-3))<.45;
  if(marks.filter(fits).length<Math.max(3,marks.length*.8))return;
  if(!runs.some((n,i)=>i%2&&Math.abs(n/unit-1)<.4))return;
  if(runs.some((n,i)=>i%2&&n<unit*.5))return;
  return {kind:'cw',tone:hz,wpm:Math.min(40,Math.max(5,Math.round(1200/unit)))};
}

function rtty(rate:number,peaks:number[],audio:()=>Int16Array):Detection|undefined{
  const recent=peaks.slice(-300);
  const a=dominant(recent),b=dominant(recent,a.hz);
  if(Math.min(a.count,b.count)<22||a.count+b.count<recent.length*.55)return;
  const shift=[170,425,850].find(s=>Math.abs(Math.abs(a.hz-b.hz)-s)<16);
  if(!shift)return;
  const mark=Math.round((a.hz+b.hz-shift)/2);
  if(mark<200||mark+shift>=rate/2)return;
  const samples=audio();
  let best:Detection|undefined,score=0;
  for(const baud of [45.45,50])for(const reverse of [false,true]){
    const config:DecoderConfig={kind:'rtty',mark,shift,baud,reverse};
    const decoder=new AudioDecoder(rate,config);
    const text=decoder.push(samples);
    const f=decoder.framing;
    if(f.run<4||!text.trim())continue;
    const merit=2*f.run+f.valid-f.error;
    if(merit>score){best={config,decoder,text};score=merit;}
  }
  return best;
}

export type Signal={name:string;detail:string};
const searching:Signal={name:'Analizando audio…',detail:'Esperando un patrón reconocible'};

function decoded(c:DecoderConfig):Signal{
  if(c.kind==='dtmf')return {name:'DTMF',detail:'Pares de tonos · teclas'};
  if(c.kind==='cw')return {name:'Morse CW',detail:c.tone+' Hz · ≈ '+c.wpm+' palabras/min'};
  return {name:'RTTY · ITA2',detail:c.mark+' Hz · salto '+c.shift+' Hz · '+String(c.baud).replace('.',',')+' baudios'+(c.reverse?' · inversa':'')};
}

// Standard SSTV leader, start, seven LSB-first VIS bits, even parity and stop.
// Identify the transmission only. No image reconstruction is attempted.
function visCode(peaks:number[],ms:number){
  const frames=(duration:number)=>Math.round(duration/ms);
  for(let end=peaks.length;end>=Math.max(frames(888),peaks.length-frames(350));end--){
    const at=(back:number)=>peaks[end-1-frames(back)];
    if(Math.abs(at(15)-1200)>35||Math.abs(at(285)-1200)>35)continue;
    if(![340,420,540,670,760,860].every(t=>Math.abs(at(t)-1900)<35))continue;
    let code=0,ones=0,valid=true;
    for(let i=0;i<8;i++){
      const hz=at(255-i*30);
      if(Math.abs(hz-1100)<35){ones++;if(i<7)code|=1<<i;}
      else if(Math.abs(hz-1300)>=35){valid=false;break;}
    }
    if(valid&&ones%2===0)return code;
  }
}

// Estimate pitch by normalized autocorrelation. Require variable pitch and
// energy across successive windows before suggesting speech.
function speechActivity(audio:Int16Array,rate:number){
  const stride=Math.max(1,Math.floor(rate/8000)),step=Math.round(rate*.04);
  const pitches:number[]=[],levels:number[]=[];
  for(let start=0;start+step<=audio.length;start+=step){
    let energy=0,best=0,pitch=0;
    for(let i=start;i<start+step;i+=stride)energy+=audio[i]**2;
    if(energy<step*16/stride)continue;
    levels.push(energy);
    for(let lag=Math.round(rate/330);lag<rate/85;lag+=stride){
      let cross=0,total=0;
      for(let i=start+lag;i<start+step;i+=stride){
        cross+=audio[i]*audio[i-lag];total+=audio[i]**2+audio[i-lag]**2;
      }
      const score=2*cross/total;
      if(score>best){best=score;pitch=rate/lag;}
    }
    if(best>.6)pitches.push(pitch);
  }
  return pitches.length>=5&&Math.max(...pitches)>Math.min(...pitches)*1.12&&Math.max(...levels)>Math.min(...levels)*2.5;
}

function identify(peaks:number[],pairs:number[],audio:Int16Array,rate:number):Signal{
  if(peaks.length<80)return searching;
  if(!audio.some(s=>Math.abs(s)>10))return {name:'Sin señal audible',detail:'Silencio o silenciador activo'};
  const a=dominant(peaks),b=dominant(peaks,a.hz);
  const n=peaks.length;
  if(a.count>n*.84)return {name:'Tono continuo',detail:'≈ '+a.hz+' Hz'};
  if(Math.min(a.count,b.count)>n*.12&&a.count+b.count>n*.62&&a.count+b.count>peaks.filter(Boolean).length*.85){
    let last=0,switches=0;
    for(const hz of peaks){
      const next=Math.abs(hz-a.hz)<30?1:Math.abs(hz-b.hz)<30?2:0;
      if(!next)continue;
      if(last&&last!==next)switches++;
      last=next;
    }
    if(switches>=4)return {name:'FSK probable',detail:'Dos tonos alternados · salto ≈ '+Math.abs(a.hz-b.hz)+' Hz'};
  }
  if(pairs.filter(Boolean).length>n*.55)return {name:'Señal multitono',detail:'Tonos simultáneos'};
  if(a.count>n*.16&&b.count<n*.08){
    let starts=0;
    for(let i=1;i<n;i++)if(!peaks[i-1]&&Math.abs(peaks[i]-a.hz)<30)starts++;
    if(starts>=2)return {name:'Tono pulsado',detail:'≈ '+a.hz+' Hz · ritmo sin confirmar'};
  }
  const tones=peaks.filter(Boolean);
  if(tones.length>n*.6&&Math.max(...tones)-Math.min(...tones)>160){
    const changes=tones.slice(1).map((v,i)=>v-tones[i]);
    if(Math.abs(tones.at(-1)!-tones[0])>.8*changes.reduce((s,d)=>s+Math.abs(d),0))
      return {name:'Barrido de frecuencia',detail:'≈ '+Math.round(tones[0])+' → '+Math.round(tones.at(-1)!)+' Hz'};
    const counts=new Map<number,number>();
    for(const hz of tones){
      const key=Math.round(hz/60);
      counts.set(key,(counts.get(key)??0)+1);
    }
    if([...counts.values()].filter(v=>v>n*.07).length>=3)
      return {name:'Señal multitono probable',detail:'Varios tonos sucesivos'};
  }
  if(speechActivity(audio,rate))return {name:'Voz probable',detail:'Altura y energía variables'};
  return {name:'Tipo indeterminado',detail:'Sin un patrón estable'};
}

export class AutoDecoder{
  signal:Signal=searching;
  private pairs:number[]=[];
  private visUntil=0;
  private nextType=0;
  private readonly dtmf:AudioDecoder;
  private readonly frame:Float64Array;
  private readonly coefficients:Float64Array;
  private readonly power:Float64Array;
  private readonly hop:number;
  private readonly buffer:Int16Array;
  private peaks:number[]=[];
  private used=0;
  private written=0;
  private total=0;
  private lastEvidence=0;
  private locked?:Detection;
  private config?:DecoderConfig;
  private nextCheck=0;

  constructor(private rate:number){
    this.dtmf=new AudioDecoder(rate,{kind:'dtmf'});
    this.frame=new Float64Array(Math.round(rate*.012));
    this.hop=Math.round(rate*hopMs/1000);
    this.buffer=new Int16Array(rate*5);
    const bins=Math.floor((Math.min(rate/2-1,4900)-base)/spacing)+1;
    this.coefficients=Float64Array.from({length:bins},(_,i)=>2*Math.cos(2*Math.PI*(base+i*spacing)/rate));
    this.power=new Float64Array(bins);
  }

  private replay(){
    const size=Math.min(this.written,this.buffer.length);
    const start=this.written%this.buffer.length;
    if(size<this.buffer.length)return this.buffer.slice(0,size);
    const data=new Int16Array(size);
    data.set(this.buffer.subarray(start));data.set(this.buffer.subarray(0,start),size-start);
    return data;
  }

  private clearHistory(){
    this.written=0;this.peaks=[];this.pairs=[];this.used=0;this.visUntil=0;
    this.nextCheck=this.total+this.rate*.24;
  }

  push(pcm:Int16Array):Result{
    const digits=this.dtmf.push(pcm);
    this.total+=pcm.length;
    if(digits){
      this.locked=undefined;this.config={kind:'dtmf'};this.lastEvidence=this.total;
      this.clearHistory();this.signal=decoded(this.config);
      return {config:this.config,text:digits};
    }
    if(this.config?.kind==='dtmf'&&this.total-this.lastEvidence>this.rate*1.5)this.config=undefined;
    for(const sample of pcm){
      this.buffer[this.written++%this.buffer.length]=sample;
      this.frame[this.used++]=sample;
      if(this.used<this.frame.length)continue;
      const hz=peak(this.frame,this.coefficients,this.power);
      let first=0,second=0;
      for(let i=1;i<this.power.length-1;i++){
        const v=this.power[i];
        if(v<=.14||v<this.power[i-1]||v<=this.power[i+1])continue;
        if(v>first){second=first;first=v;}else if(v>second)second=v;
      }
      const pair=second>.14&&first+second>.69;
      this.peaks.push(pair?0:hz);
      this.pairs.push(pair?1:0);
      this.frame.copyWithin(0,this.hop);this.used-=this.hop;
      const cfg=this.locked?.config;
      // A carrier left on the same pitch is insufficient evidence of keying.
      if(cfg?.kind==='cw'&&Math.abs(this.peaks.at(-2)!-cfg.tone)<30&&Math.abs(this.peaks.at(-1)!-cfg.tone)>=30)
        this.lastEvidence=this.total;
    }
    if(this.peaks.length>1200){this.peaks=this.peaks.slice(-1200);this.pairs=this.pairs.slice(-1200);}
    if(this.locked){
      const {decoder,config}=this.locked;
      const frames=decoder.framing.valid;
      const text=decoder.push(pcm);
      if(config.kind==='rtty'&&decoder.framing.valid>frames)this.lastEvidence=this.total;
      if(this.total-this.lastEvidence<this.rate*1.25)return {config:this.config,text};
      // Retain the beginning of a different transmission while dropping the old lock.
      this.locked=undefined;this.config=undefined;
      this.peaks=this.peaks.slice(-300);this.pairs=this.pairs.slice(-300);
      const recent=this.replay().slice(-Math.round(this.rate*1.2));
      this.buffer.set(recent);this.written=recent.length;
    }
    if(this.total<this.nextCheck)return {config:this.config,text:''};
    this.nextCheck=this.total+this.rate*.16;
    const vis=visCode(this.peaks,this.hop*1000/this.rate);
    if(vis!==undefined){
      this.visUntil=this.total+this.rate*5;
      this.config=undefined;
      this.signal={name:'SSTV · imagen',detail:'Cabecera VIS '+vis+' · sin reconstrucción de imagen'};
    }
    if(this.total<this.visUntil)return {text:''};
    let found=rtty(this.rate,this.peaks,()=>this.replay().subarray(-Math.round(this.rate*1.5)));
    if(!found){
      const config=morseConfig(this.peaks,this.hop*1000/this.rate);
      if(config){
        const decoder=new AudioDecoder(this.rate,config);
        const text=decoder.push(this.replay());
        if(text.trim()&&!text.includes('·'))found={config,decoder,text};
      }
    }
    if(!found){
      if(!this.config&&this.total>=this.nextType){
        this.nextType=this.total+this.rate*.32;
        this.signal=identify(this.peaks.slice(-240),this.pairs.slice(-240),this.replay().subarray(-this.rate),this.rate);
      }
      return {config:this.config,text:''};
    }
    this.signal=decoded(found.config);
    this.locked=found;this.config=found.config;this.lastEvidence=this.total;
    return {config:found.config,text:found.text};
  }
}
