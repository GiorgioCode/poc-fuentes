import type {Range,View} from './kiwi-navigation';
import {palettes,colorTable,type Palette} from './kiwi-palettes';

export type RadioBand=Range & {freq:number;low:number;high:number};
type Row=Range & {samples:Uint8Array};

export class RadioVisual {
  readonly spectrum=document.createElement('canvas');
  readonly waterfall=document.createElement('canvas');
  readonly axis=document.createElement('div');
  private trace:Float32Array|undefined;
  private peaks:Float32Array|undefined;
  private hold=false;
  private band:RadioBand|undefined;
  private view:View|undefined;
  private history:Row[]=[];
  private readonly water:CanvasRenderingContext2D;
  private readonly row:ImageData;
  private readonly image:ImageData;
  private palette:Palette='ocean';
  private colors=colorTable(this.palette);
  private floor=-125;
  private ceiling=-48;

  constructor(container:HTMLElement){
    this.spectrum.width=this.waterfall.width=1024;
    this.spectrum.height=190;this.waterfall.height=200;
    this.water=this.waterfall.getContext('2d')!;
    this.water.globalCompositeOperation='copy';
    this.row=this.water.createImageData(this.waterfall.width,1);
    this.image=this.water.createImageData(this.waterfall.width,this.waterfall.height);
    this.axis.className='kiwi-axis';
    this.spectrum.setAttribute('aria-label','Espectro de radio');
    this.waterfall.setAttribute('aria-label','Cascada del espectro');
    container.append(this.spectrum,this.axis,this.waterfall);
  }

  clear(){
    this.trace=undefined;this.peaks=undefined;this.band=undefined;this.history=[];
    this.view=undefined;
    this.spectrum.setAttribute('aria-label','Espectro de radio');
    for(const canvas of [this.spectrum,this.waterfall])canvas.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height);
  }

  setView(view:View){
    if(this.view?.audio!==view.audio&&this.view)this.clear();
    if(this.view?.left===view.left&&this.view?.right===view.right)return;
    this.view=view;
    this.spectrum.setAttribute('aria-label',view.audio?'Espectro de audio':'Espectro de radio');
    this.redraw();
  }

  setPalette(name:Palette){
    if(name===this.palette)return;
    this.palette=name;this.colors=colorTable(name);this.redraw();
  }

  level(fraction:number){
    if(!this.view||!this.trace||!this.band)return;
    const hz=this.view.left+fraction*(this.view.right-this.view.left);
    const index=Math.floor((hz-this.band.left)/(this.band.right-this.band.left)*this.trace.length);
    if(index>=0&&index<this.trace.length)return Math.round(this.trace[index]-255);
  }

  // Every row keeps its original frequency interval. A delayed receiver frame
  // is only displayed where it overlaps the requested view.
  private paint(row:Row,pixels:Uint32Array,y:number,view:View){
    const width=this.waterfall.width;
    const factor=row.samples.length/(row.right-row.left);
    const start=(view.left-row.left)*factor,step=(view.right-view.left)*factor/width;
    const scale=255/(this.ceiling-this.floor),base=255+this.floor;
    for(let x=0;x<width;x++){
      const source=Math.floor(start+(x+.5)*step);
      const value=row.samples[source];
      pixels[y*width+x]=value===undefined?0:this.colors[Math.max(0,Math.min(255,Math.round((value-base)*scale)))];
    }
  }

  private redraw(){
    if(!this.view)return;
    const pixels=new Uint32Array(this.image.data.buffer);
    pixels.fill(0);
    for(let y=0;y<this.history.length;y++)this.paint(this.history[y],pixels,y,this.view);
    this.water.putImageData(this.image,0,0);
    this.drawTrace();
  }

  draw(samples:Uint8Array,band:RadioBand,floor:number,ceiling:number,hold:boolean,smoothing:number){
    if(!this.view)return;
    if(this.band?.left!==band.left||this.band.right!==band.right){
      this.trace=Float32Array.from(samples);this.peaks=Float32Array.from(samples);
    }
    this.band=band;this.hold=hold;
    const trace=this.trace!,peaks=this.peaks!;
    for(let i=0;i<samples.length;i++){
      trace[i]=trace[i]*smoothing+samples[i]*(1-smoothing);
      peaks[i]=hold?Math.max(trace[i],peaks[i]):trace[i];
    }
    const row={left:band.left,right:band.right,samples:samples.slice()};
    this.history.unshift(row);
    if(this.history.length>this.waterfall.height)this.history.pop();
    if(this.floor!==floor||this.ceiling!==ceiling){
      this.floor=floor;this.ceiling=ceiling;this.redraw();return;
    }
    // Normal streaming only scrolls the existing image and paints one scanline.
    this.water.drawImage(this.waterfall,0,1);
    this.paint(row,new Uint32Array(this.row.data.buffer),0,this.view);
    this.water.putImageData(this.row,0,0);
    this.drawTrace();
  }

  private drawTrace(){
    const {band,view,trace,peaks,floor,ceiling}=this;
    if(!view||!band||!trace||!peaks)return;
    const spectrum=this.spectrum.getContext('2d')!;
    const {width,height}=this.spectrum,colors=palettes[this.palette];
    const toY=(v:number)=>height*(1-Math.max(0,Math.min(1,(v-floor)/(ceiling-floor))));
    const toX=(v:number)=>width*(v-view.left)/(view.right-view.left);
    spectrum.fillStyle='#081523';spectrum.fillRect(0,0,width,height);
    spectrum.strokeStyle='#233b50';spectrum.lineWidth=1;
    for(let i=1;i<=7;i++){
      spectrum.beginPath();spectrum.moveTo(i*width/8,0);spectrum.lineTo(i*width/8,height);spectrum.stroke();
    }
    const scaleX=width/Math.max(1,this.spectrum.clientWidth),scaleY=height/Math.max(1,this.spectrum.clientHeight);
    spectrum.font='11px system-ui';spectrum.fillStyle='#a3bcca';
    for(const f of [.2,.4,.6,.8]){
      const y=f*height;spectrum.beginPath();spectrum.moveTo(0,y);spectrum.lineTo(width,y);spectrum.stroke();
      spectrum.save();spectrum.scale(scaleX,scaleY);
      spectrum.fillText(String(Math.round(ceiling-(ceiling-floor)*f)),6,y/scaleY-3);
      spectrum.restore();
    }
    const lo=toX(view.audio?band.low:band.freq+band.low/1000),hi=toX(view.audio?band.high:band.freq+band.high/1000);
    if(!view.audio||lo>0||hi<width){
      spectrum.fillStyle='#f8ba511f';spectrum.fillRect(lo,0,Math.max(2,hi-lo),height);
      spectrum.fillStyle='#ffcb7999';
      for(const x of [lo,hi])spectrum.fillRect(x,0,1,height);
    }
    const start=toX(band.left),end=toX(band.right);
    const plot=(values:Float32Array,color:string,fill:boolean)=>{
      if(end<0||start>=width)return;
      const path=new Path2D();
      const step=(end-start)/values.length;
      path.moveTo(start,toY(values[0]-255));
      for(let i=0;i<values.length;i++)path.lineTo(start+(i+.5)*step,toY(values[i]-255));
      path.lineTo(end,toY(values[values.length-1]-255));
      spectrum.lineWidth=fill?1.7:1.3;spectrum.strokeStyle=color;spectrum.stroke(path);
      if(fill){
        path.lineTo(end,height);path.lineTo(start,height);
        const gradient=spectrum.createLinearGradient(0,0,0,height);
        gradient.addColorStop(0,color+'80');gradient.addColorStop(1,color+'0a');
        spectrum.fillStyle=gradient;spectrum.fill(path);
      }
    };
    if(this.hold)plot(peaks,colors.peak,false);
    plot(trace,colors.trace,true);
    if(!view.audio||band.freq){
      spectrum.fillStyle=view.audio?'#ff8377':'#ffcb79';
      spectrum.fillRect(toX(band.freq),0,2,height);
    }
  }
}

export function wav(chunks:Int16Array[],rate:number){
  const length=chunks.reduce((sum,block)=>sum+block.length*2,0);
  const header=new ArrayBuffer(44), view=new DataView(header);
  const ascii=(at:number,text:string)=>{for(const char of text)view.setUint8(at++,char.charCodeAt(0));};
  ascii(0,'RIFF');view.setUint32(4,length+36,true);ascii(8,'WAVEfmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);
  ascii(36,'data');view.setUint32(40,length,true);
  return new Blob([header,...chunks.map(chunk=>{
    const data=new ArrayBuffer(chunk.length*2), pcm=new DataView(data);
    chunk.forEach((x,i)=>pcm.setInt16(i*2,x,true));return data;
  })],{type:'audio/wav'});
}
