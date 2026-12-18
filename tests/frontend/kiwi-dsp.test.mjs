import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles}=await build({stdin:{contents:"export * from './frontend/kiwi-dsp';export * from './frontend/kiwi-decoders';export * from './frontend/kiwi-auto';",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm'});
const {AudioFilters,flat,AudioDecoder,AutoDecoder}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));

const rate=11998;
function tone(seconds,...frequencies){
  return Int16Array.from({length:Math.round(seconds*rate)},(_,i)=>
    frequencies.reduce((sum,hz)=>sum+9000*Math.sin(i*2*Math.PI*hz/rate),0));
}
function decode(config,blocks){
  const pcm=Int16Array.from(blocks.flatMap(block=>Array.from(block)));
  const decoder=new AudioDecoder(rate,config);
  let text='';
  for(let n=0;n<pcm.length;n+=511)text+=decoder.push(pcm.subarray(n,n+511));
  return text;
}

test('DSP passthrough preserves PCM exactly, filters stay continuous across packets',()=>{
  const audio=tone(.5,110,700,3900);
  const processor=new AudioFilters(rate,flat);
  assert.equal(processor.process(audio),audio);
  const settings={...flat,highpass:300,lowpass:2700,hum:50};
  const a=new AudioFilters(rate,settings), b=new AudioFilters(rate,settings);
  assert.deepEqual(a.process(audio),Int16Array.from([...b.process(audio.slice(0,208)),...b.process(audio.slice(208))]));
  processor.configure(settings);
  processor.process(audio);
  processor.configure(flat);
  assert.deepEqual(processor.process(audio).slice(120),audio.slice(120));
});

test('Voice, CW, notch and mains filters reject out-of-band tones',()=>{
  function ratio(settings,hz){
    const filter=new AudioFilters(rate,{...flat,...settings});
    const output=filter.process(tone(1,hz)).slice(-4096);
    return Math.sqrt(output.reduce((sum,x)=>sum+x*x,0)/output.length)/6364;
  }
  const voice={highpass:300,lowpass:2700};
  assert.ok(ratio(voice,1000)>.95);
  assert.ok(ratio(voice,100)<.05);
  assert.ok(ratio(voice,4500)<.05);
  assert.ok(ratio({notch:950},950)<.01);
  assert.ok(ratio({notch:950},1400)>.95);
  assert.ok(ratio({cw:600},600)>.95);
  assert.ok(ratio({cw:600},1200)<.05);
  for(const hum of [50,60]){
    for(const n of [1,2,3])assert.ok(ratio({hum},hum*n)<.04);
  }
});

test('DTMF detects all sixteen pairs, holds and repeats, ignoring single tones',()=>{
  const blocks=[tone(.18,697),tone(.08)];
  for(const row of [697,770,852,941]){
    for(const col of [1209,1336,1477,1633])blocks.push(tone(.09,row,col),tone(.06));
  }
  blocks.push(tone(.4,941,1633),tone(.2));
  assert.equal(decode({kind:'dtmf'},blocks),'123A456B789C*0#DD');
});

test('CW separates characters and words across packets at different speeds',()=>{
  for(const wpm of [10,20,32]){
    const dot=1.2/wpm,blocks=[tone(dot*4,1450),tone(dot*2)];
    for(const [index,char] of ['...','---','...','-..','.'].entries()){
      for(const symbol of char)blocks.push(tone(dot*(symbol==='.'?1:3),600),tone(dot));
      blocks.push(tone(dot*(index===2?6:2)));
    }
    assert.equal(decode({kind:'cw',tone:600,wpm},blocks).trim(),'SOS DE');
  }
});

test('RTTY synchronizes on start bits, ITA2 letters and figures, normal and reverse',()=>{
  for(const reverse of [false,true])for(const baud of [45.45,50]){
    const config={kind:'rtty',mark:2125,shift:170,baud,reverse};
    const bit=(isMark,count=1)=>tone(count/baud,Boolean(isMark)!==reverse?2125:2295);
    const blocks=[bit(true,3)];
    for(const code of [31,20,6,4,27,23,19,1,31,3]){
      blocks.push(bit(false));
      for(let b=0;b<5;b++)blocks.push(bit(code&(1<<b)));
      blocks.push(bit(true,1.5));
    }
    assert.equal(decode(config,blocks),'HI 123A');
  }
});

function automatic(blocks,decoder=new AutoDecoder(rate)){
  const pcm=Int16Array.from(blocks.flatMap(block=>Array.from(block)));
  let text='',config;
  for(let i=0;i<pcm.length;i+=511){
    const result=decoder.push(pcm.subarray(i,i+511));
    if(result.config)config=result.config;
    text+=result.text;
  }
  return {config,text:text.trim()};
}

function morseAudio(wpm,hz){
  const dot=1.2/wpm,blocks=[tone(.2)];
  for(const ch of ['...','---','...']){
    for(const symbol of ch)blocks.push(tone(dot*(symbol==='.'?1:3),hz),tone(dot));
    blocks.push(tone(dot*2));
  }
  return [...blocks,tone(.4)];
}

test('Auto reconoce Morse a distintos tonos y velocidades sin perder el comienzo',()=>{
  for(const [wpm,hz] of [[10,830],[20,600],[32,721],[15,490],[40,1050],[5,600]]){
    const result=automatic(morseAudio(wpm,hz));
    assert.equal(result.text,'SOS',JSON.stringify({hz,wpm,result}));
    assert.equal(result.config.kind,'cw');
    assert.ok(Math.abs(result.config.tone-hz)<10);
  }
});

function rttyAudio(mark,shift,baud,reverse){
  const bit=(isMark,count=1)=>tone(count/baud,Boolean(isMark)!==reverse?mark:mark+shift);
  const blocks=[bit(true,3)];
  for(const code of [31,20,6,4,27,23,19,1,31,3]){
    blocks.push(bit(false));
    for(let b=0;b<5;b++)blocks.push(bit(code&(1<<b)));
    blocks.push(bit(true,1.5));
  }
  return blocks;
}

test('Auto reconoce encuadre, velocidad y polaridad de RTTY',()=>{
  for(const reverse of [false,true])for(const baud of [45.45,50])for(const shift of [170,425,850]){
    const result=automatic(rttyAudio(shift===170?2125:1463,shift,baud,reverse));
    assert.equal(result.text,'HI 123A',JSON.stringify({shift,baud,reverse,result}));
    assert.equal(result.config.kind,'rtty');
    assert.equal(result.config.baud,baud);
    assert.equal(result.config.reverse,reverse);
  }
});

test('Auto ignora silencio, ruido y portadoras continuas y cambia entre transmisiones',()=>{
  let seed=23;
  const noise=Int16Array.from({length:rate*2},()=>((seed=seed*16807%2147483647)%10000)-5000);
  const decoder=new AutoDecoder(rate);
  assert.deepEqual(automatic([tone(1),noise,tone(2,600),tone(1),tone(1,800,1500)],decoder),{config:undefined,text:''});
  const pairs=automatic([tone(.12,697,1209),tone(.1),tone(.12,770,1336),tone(.3)],decoder);
  assert.equal(pairs.config.kind,'dtmf');
  assert.equal(pairs.text,'15');
  assert.equal(automatic(morseAudio(20,700),decoder).text,'SOS');
  assert.equal(automatic([tone(1.5),...rttyAudio(2125,170,45.45,false)],decoder).text,'HI 123A');
});

test('Identificación independiente del texto sobre señales no decodificables',()=>{
  const sweep=Int16Array.from({length:rate},(_,i)=>9000*Math.sin(2*Math.PI*(500+500*i/rate)*i/rate));
  const voice=Int16Array.from({length:rate},(_,i)=>{
    const t=i/rate,phase=2*Math.PI*(115+35*t)*t;
    return (3500+2200*Math.sin(17*t))*(Math.sin(phase)+Math.sin(2*phase)+Math.sin(3*phase));
  });
  let seed=71;
  const noise=Int16Array.from({length:rate},()=>((seed=seed*16807%2147483647)%10000)-5000);
  for(const [expected,blocks] of [
    ['Sin señal audible',[tone(1)]],
    ['Tipo indeterminado',[noise]],
    ['Tono continuo',[tone(1,950)]],
    ['FSK probable',Array.from({length:20},(_,i)=>tone(.05,i%2?1000:1300))],
    ['Señal multitono',[tone(1,800,1500)]],
    ['Señal multitono probable',Array.from({length:15},(_,i)=>tone(.07,800+300*(i%3)))],
    ['Barrido de frecuencia',[sweep]],
    ['Voz probable',[voice]],
    ['Tono pulsado',[tone(.1),tone(.15,2200),tone(.1),tone(.24,2200),tone(.08),tone(.12,2200),tone(.21)]]
  ]){
    const decoder=new AutoDecoder(rate);
    const result=automatic(blocks,decoder);
    assert.equal(decoder.signal.name,expected);
    assert.equal(result.text,'');
  }
});

test('Reconoce una imagen SSTV mediante VIS y descarta paridad incorrecta',()=>{
  for(const valid of [true,false]){
    const decoder=new AutoDecoder(rate);
    const bits=Array.from({length:7},(_,i)=>tone(.03,44&(1<<i)?1100:1300));
    const result=automatic([tone(.3,1900),tone(.01,1200),tone(.3,1900),tone(.03,1200),
      ...bits,tone(.03,valid?1100:1300),tone(.03,1200),tone(.35,1600)],decoder);
    assert.equal(result.text,'');
    assert.equal(decoder.signal.name.includes('SSTV'),valid);
    if(valid)assert.match(decoder.signal.detail,/VIS 44/);
  }
});

test('Auto deja de anunciar Morse si queda un tono continuo a la misma frecuencia',()=>{
  const decoder=new AutoDecoder(rate);
  assert.equal(automatic(morseAudio(20,700),decoder).text,'SOS');
  assert.equal(automatic([tone(2,700)],decoder).text,'');
  assert.equal(decoder.signal.name,'Tono continuo');
});
