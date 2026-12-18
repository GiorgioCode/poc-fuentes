// Streaming audio analysis. Window boundaries are independent of WebSocket packets.
export type DecoderConfig=
  |{kind:'dtmf'}
  |{kind:'cw'; tone:number; wpm:number}
  |{kind:'rtty'; mark:number; baud:number; shift:number; reverse:boolean};

const tones=[697,770,852,941,1209,1336,1477,1633];
const keys='123A456B789C*0#D';
const morse=new Map([
  '.-','-...','-.-.','-..','.','..-.','--.','....','..','.---','-.-','.-..','--','-.',
  '---','.--.','--.-','.-.','...','-','..-','...-','.--','-..-','-.--','--..',
  '-----','.----','..---','...--','....-','.....','-....','--...','---..','----.',
  '.-.-.-','--..--','..--..','-..-.','-...-','-....-','.--.-.','--.--','.-.-.'
].map((pattern,i)=>[pattern,'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?/=-@Ñ+'[i]]));
const letters='\0E\nA SIU\rDRJNFCKTZLWHYPQOBG\0MXV\0';
const figures=[
  '\0','3','\n','-',' ',"'",'8','7','\r','\0','4','\0',',','!',':','(',
  '5','+',')','2','£','6','0','1','9','?','&','\0','.','/',';','\0'
];

// Goertzel power as a fraction of the total energy in the observation window.
export function fraction(samples:Float64Array,coefficient:number,energy:number){
  let s1=0,s2=0;
  for(let i=0;i<samples.length;i++){
    const s=samples[i]+coefficient*s1-s2;
    s2=s1;s1=s;
  }
  return 2*(s1*s1+s2*s2-coefficient*s1*s2)/(samples.length*energy);
}

export class AudioDecoder {
  private readonly samples:Float64Array;
  private readonly coefficients:number[];
  private readonly hop:number;
  private used=0;
  private time=0;
  private candidate='';
  private repeats=0;
  private held='';
  private on=false;
  private changed=0;
  private symbols='';
  private wordPending=false;
  private lastMark=-Infinity;
  private sampleAt=0;
  private bit=-1;
  private code=0;
  private shifted=false;
  private lastFrame=-Infinity;
  private consecutive=0;
  // Only valid start/data/stop frames contribute to automatic RTTY identification.
  readonly framing={valid:0,run:0,error:0};

  constructor(private readonly rate:number,private readonly config:DecoderConfig){
    const frequencies=config.kind==='dtmf'?tones:config.kind==='cw'?[config.tone]:[config.mark,config.mark+config.shift];
    const windowMs=config.kind==='dtmf'?25:config.kind==='cw'?16:10;
    const stepMs=config.kind==='dtmf'?10:config.kind==='cw'?4:2;
    this.samples=new Float64Array(Math.round(rate*windowMs/1000));
    this.hop=Math.round(rate*stepMs/1000);
    this.coefficients=frequencies.map(hz=>2*Math.cos(2*Math.PI*hz/rate));
  }

  push(pcm:Int16Array){
    let result='';
    for(let i=0;i<pcm.length;i++){
      this.samples[this.used++]=pcm[i];
      if(this.used<this.samples.length)continue;
      this.time+=this.hop/this.rate;
      let energy=0;
      for(let k=0;k<this.samples.length;k++)energy+=this.samples[k]**2;
      const powers=this.coefficients.map(c=>energy>this.samples.length*16?fraction(this.samples,c,energy):0);
      if(this.config.kind==='dtmf')result+=this.dtmf(powers);
      else if(this.config.kind==='cw')result+=this.cw(powers[0],1.2/this.config.wpm);
      else result+=this.rtty(powers,this.config);
      this.samples.copyWithin(0,this.hop);
      this.used-=this.hop;
    }
    return result;
  }

  private dtmf(power:number[]){
    const row=Math.max(...power.slice(0,4)),column=Math.max(...power.slice(4));
    const r=power.indexOf(row),c=power.indexOf(column,4);
    const clean=row+column>.68 && Math.min(row,column)>.09 &&
      power.every((p,i)=>i===r||i===c||p<(i<4?row:column)*.25);
    const symbol=clean?keys[r*4+c-4]:'';
    if(symbol!==this.candidate){this.candidate=symbol;this.repeats=0;}
    if(++this.repeats<3||this.held===symbol)return '';
    this.held=symbol;
    return symbol;
  }

  private cw(power:number,unit:number){
    const active=power>(this.on ? .23 : .42);
    const duration=(this.time-this.changed)/unit;
    if(active!==this.on){
      if(this.on){
        if(duration>=.38&&duration<5)this.symbols+=duration<2?'.':'-';
        else if(duration>=5)this.symbols='';
        if(this.symbols.length>7)this.symbols='';
      }
      this.changed=this.time;
      this.on=active;
    }else if(!active){
      if(this.symbols&&duration>=2){
        const symbol=morse.get(this.symbols)??'·';
        this.symbols='';this.wordPending=true;
        return symbol;
      }
      if(this.wordPending&&duration>=5){this.wordPending=false;return ' ';}
    }
    return '';
  }

  private rtty([lower,upper]:number[],config:Extract<DecoderConfig,{kind:'rtty'}>){
    const strong=Math.max(lower,upper)>.28;
    const mark=(lower>upper)!==config.reverse;
    const period=1/config.baud;
    // Synchronize to the mark-to-space edge. Check the middle of the start
    // bit, five LSB-first data bits and one stop bit of each ITA2 character.
    // A window straddling the edge may contain neither clear tone.
    if(this.bit<0&&this.time-this.lastMark<period*.5&&strong&&!mark){
      this.sampleAt=this.time+period*.5;
      this.bit=0;this.code=0;
    }
    if(strong)this.lastMark=mark?this.time:-Infinity;
    if(this.bit<0||this.time<this.sampleAt)return '';
    this.sampleAt+=period;
    if(!strong||(this.bit===0&&mark)){this.bit=-1;return '';}
    if(this.bit===6){
      this.bit=-1;
      if(!mark)return '';
      const spacing=(this.time-this.lastFrame)/period;
      this.lastFrame=this.time;
      const error=Math.abs(spacing-7.5);
      this.consecutive=error<=.55?this.consecutive+1:1;
      this.framing.run=Math.max(this.framing.run,this.consecutive);
      this.framing.valid++;
      this.framing.error+=Math.min(error,1);
      if(this.code===27||this.code===31){this.shifted=this.code===27;return '';}
      const char=(this.shifted?figures:letters)[this.code];
      return char==='\0'||char==='\r'?'':char;
    }
    if(this.bit>0&&mark)this.code|=1<<(this.bit-1);
    this.bit++;
    return '';
  }
}
