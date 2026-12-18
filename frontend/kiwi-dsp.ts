// The receiver sends demodulated mono PCM. Keep the stream at its native rate
// through the filters and WAV encoder, before browser resampling and volume.
export type AudioSettings={
  highpass:number; lowpass:number; notch:number; q:number; hum:number; cw:number;
};

export const flat:AudioSettings={highpass:0,lowpass:6000,notch:0,q:20,hum:0,cw:0};

type BiquadType='lowpass'|'highpass'|'notch'|'bandpass';

// Normalized second-order sections from the W3C Audio EQ Cookbook.
function section(type:BiquadType,hz:number,q:number,rate:number){
  const w=2*Math.PI*hz/rate, c=Math.cos(w), a=Math.sin(w)/(2*q), scale=1/(1+a);
  const b=type==='lowpass'?(1-c)/2:type==='highpass'?(1+c)/2:type==='bandpass'?a:1;
  const b0=b*scale, b2=type==='bandpass'?-b0:b0;
  const a1=-2*c*scale,a2=(1-a)*scale;
  const b1=type==='notch'?a1:type==='bandpass'?0:type==='lowpass'?2*b0:-2*b0;
  let z1=0,z2=0;
  return (x:number)=>{
    const y=b0*x+z1;
    z1=b1*x-a1*y+z2;
    z2=b2*x-a2*y;
    return y;
  };
}

function chain(settings:AudioSettings,rate:number){
  const {highpass,lowpass,notch,q,hum,cw}=settings;
  const filters:ReturnType<typeof section>[]=[];
  for(const quality of [.5411961,1.306563]){
    if(highpass>0&&highpass<rate/2)filters.push(section('highpass',highpass,quality,rate));
    if(lowpass<rate/2)filters.push(section('lowpass',lowpass,quality,rate));
  }
  if(cw&&cw<rate/2){
    for(let i=0;i<2;i++)filters.push(section('bandpass',cw,cw/160,rate));
  }
  if(notch&&notch<rate/2)filters.push(section('notch',notch,q,rate));
  if(hum)for(const n of [1,2,3])filters.push(section('notch',hum*n,25,rate));
  if(!filters.length)return undefined;
  return (sample:number)=>{
    for(const filter of filters)sample=filter(sample);
    return sample;
  };
}

export class AudioFilters {
  private current:ReturnType<typeof chain>;
  private previous:ReturnType<typeof chain>;
  private fade=0;
  private started=false;
  constructor(private readonly rate:number,settings:AudioSettings){
    this.current=chain(settings,rate);
  }
  configure(settings:AudioSettings){
    this.previous=this.current;
    this.current=chain(settings,this.rate);
    // Crossfade the two filters over 10 ms when turning a dial during reception.
    this.fade=this.started?Math.round(this.rate*.01):0;
  }
  process(input:Int16Array){
    this.started=true;
    if(!this.current&&!this.fade)return input;
    const result=new Int16Array(input.length);
    for(let i=0;i<input.length;i++){
      const x=input[i];
      let y=this.current?.(x)??x;
      if(this.fade){
        const before=this.previous?.(x)??x;
        y+=(before-y)*this.fade/Math.round(this.rate*.01);
        this.fade--;
        if(this.fade===0)this.previous=undefined;
      }
      result[i]=Math.max(-32768,Math.min(32767,Math.round(y)));
    }
    return result;
  }
}
