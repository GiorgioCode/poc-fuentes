import {AutoDecoder} from './kiwi-auto';

let decoder:AutoDecoder|undefined;
self.onmessage=({data}:{data:{rate:number;samples:Int16Array}})=>{
  const {rate,samples}=data;
  decoder??=new AutoDecoder(rate);
  const size=Math.round(rate*.04);
  for(let i=0;i<samples.length;i+=size){
    const before=decoder.signal;
    const {text}=decoder.push(samples.subarray(i,i+size));
    if(text||before!==decoder.signal)self.postMessage({signal:decoder.signal,text});
  }
};
