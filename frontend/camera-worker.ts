export type IndexInfo={pages:number;count:number;version:string;generated:string};
export type Row=[string,number,number,string,string,string,string,string,string,string,string?,boolean?];
type Query={countries:string[];mode:string;provider:string;category:string;search:string;offset:number};
type View={zoom:number;west:number;east:number;south:number;north:number};
const rows:Row[]=[],countries=new Set<string>(),categories=new Set<string>(),providers=new Set<string>();
let matches:Row[]=[],query:Query,view:View,loaded=0,failed=0,regional='Consultando fuentes regionales…';
const normalize=(value:string)=>value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
function add(row:Row){
  rows.push(row);countries.add(row[4]);categories.add(row[6]);providers.add(row[7]);
}
function filter(){
  const words=normalize(query.search).split(/\s+/).filter(Boolean);
  const codes=new Set(query.countries);
  matches=rows.filter(r=>{
    if(codes.size&&!codes.has(r[4])||query.category&&query.category!==r[6]||query.provider&&query.provider!==r[7])return false;
    if(query.mode&&query.mode!==r[8]&&!(r[8]==='dual'&&['image','video'].includes(query.mode)))return false;
    if(!words.length)return true;
    const text=normalize([r[0],r[3],r[4],r[5],r[7],r[9]].join(' '));
    return words.every(w=>text.includes(w));
  });
  postMessage({count:matches.length,results:matches.slice(query.offset,query.offset+30)});
  draw();
}
function draw(){
  if(!view)return;
  const {zoom,west,east,south,north}=view;
  const cells=new Map<number,{row:Row;x:number;y:number;n:number}>();
  const size=12*2**Math.floor(zoom),pad=(east-west)*.2,dy=(north-south)*.2;
  for(const row of matches){
    const [,x,y]=row;
    if(zoom>=5&&(y<south-dy||y>north+dy||[x,x-360,x+360].every(l=>l<west-pad||l>east+pad)))continue;
    const lat=Math.max(-85,Math.min(85,y))*Math.PI/180;
    const key=zoom>=15?cells.size:Math.floor((x+180)/360*size)*(size+1)+Math.floor(size*(1-Math.asinh(Math.tan(lat))/Math.PI)/2);
    const cell=cells.get(key);
    if(cell){cell.x+=x;cell.y+=y;cell.n++;}
    else cells.set(key,{row,x,y,n:1});
  }
  const features=Array.from(cells.values(),({row,x,y,n})=>({
    type:'Feature',geometry:{type:'Point',coordinates:[x/n,y/n]},
    properties:n>1?{point_count:n,point_count_abbreviated:n>=1000?Number((n/1000).toFixed(1))+'k':String(n)}:
      {id:row[0],name:row[3],media_mode:row[8],camera_direction:row[10],approximate:row[11]}
  }));
  postMessage({features});
}
function progress(){
  postMessage({loaded,failed,regional,countries:[...countries],categories:[...categories],providers:[...providers]});
  filter();
}
async function json(url:string){
  const response=await fetch(url);
  if(!response.ok)throw Error(String(response.status));
  return response.json();
}
async function load(index:IndexInfo){
  let cursor=0;
  async function pages(){
    while(cursor<index.pages){
      const page=cursor++;
      const url='/api/cameras/index/'+page+'?version='+encodeURIComponent(index.version);
      try{
        const data:Row[]=await json(url).catch(()=>json(url));
        for(const row of data)add(row);
        loaded+=data.length;
      }catch{failed++;}
      postMessage({loaded,failed,regional});
      if(page===0||rows.length%48000===0)progress();
    }
  }
  await Promise.all(Array.from({length:4},pages));
  progress();
}
async function supplement(){
  try{
    const data=await json('/api/layers/cctv');
    for(const {geometry,properties:p} of data.data.features){
      add([p.id,geometry.coordinates[0],geometry.coordinates[1],p.name,p.country||'ZZ',p.location||'',p.category||'Otras',p.provider||'Regional',p.media_format==='mjpeg'?'mjpeg':p.media_type,'',p.camera_direction,p.approximate]);
    }
    regional=data.data.features.length.toLocaleString('es-AR')+' regionales';
  }catch{regional='Fuentes regionales no disponibles';}
  progress();
}
self.onmessage=({data}:MessageEvent)=>{
  if(data.query){query=data.query;filter();}
  if(data.view){view=data.view;draw();}
  if(data.index){void load(data.index);void supplement();}
  if(data.random&&matches.length)postMessage({choice:matches[Math.floor(Math.random()*matches.length)]});
};
