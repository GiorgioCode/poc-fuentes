export const palettes={
  ocean:{label:'Océano',colors:['#040b1b','#0c1b40','#173669','#17588b','#107da0','#0da7ab','#43cbac','#9de29a','#fbe478','#fff6cb','#ffffff'],trace:'#6df1de',peak:'#e1a4ff'},
  thermal:{label:'Térmica',colors:['#0b081b','#221437','#41205f','#70257c','#a32e75','#d3445e','#f26742','#ff993f','#ffd068','#fff5b0','#ffffff'],trace:'#ffb573',peak:'#f696e3'},
  phosphor:{label:'Fósforo',colors:['#020e10','#09251f','#0b3c2f','#11533c','#126c49','#1d8655','#35a863','#62cb77','#92e791','#cbffba','#f3fff1'],trace:'#93ffae',peak:'#ffe797'}
};
export type Palette=keyof typeof palettes;

// Build the lookup table once, in the same byte order as the canvas ImageData.
export function colorTable(name:Palette){
  const stops=palettes[name].colors.map(hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
  const bytes=new Uint8ClampedArray(256*4);
  for(let i=0;i<256;i++){
    const t=i/255*(stops.length-1),k=Math.min(stops.length-2,Math.floor(t));
    for(let c=0;c<3;c++)bytes[i*4+c]=stops[k][c]+(stops[k+1][c]-stops[k][c])*(t-k);
    bytes[i*4+3]=255;
  }
  return new Uint32Array(bytes.buffer);
}
