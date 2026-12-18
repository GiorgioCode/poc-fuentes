type Props=Record<string,any>;
export function splitDateline(coordinates:number[][]):number[][][]{
  if(!coordinates.length)return [];
  const lines:number[][][]=[[coordinates[0]]];
  for(let i=1;i<coordinates.length;i++){
    const a=coordinates[i-1],b=coordinates[i];
    if(Math.abs(b[0]-a[0])>180){
      const edge=a[0]>0?180:-180,unwrapped=b[0]+(a[0]>0?360:-360),fraction=(edge-a[0])/(unwrapped-a[0]),lat=a[1]+(b[1]-a[1])*fraction;
      lines.at(-1)!.push([edge,lat]);lines.push([[-edge,lat],b]);
    }else lines.at(-1)!.push(b);
  }
  return lines.filter(line=>line.length>1);
}
function numeric(value:unknown){return value!==null&&value!==undefined&&value!==''&&typeof value!=='boolean'&&Number.isFinite(Number(value))?Number(value):null;}
export function motionProjection(layer:string,coordinates:number[],props:Props,now=Date.now()){
  const minutes=layer==='aircraft'?2:5,ageLimit=layer==='aircraft'?90:180;
  const unavailable=(reason:string)=>({lines:[] as number[][][],minutes,validForMs:0,note:'Sin proyección: '+reason});
  if(!['aircraft','vessels'].includes(layer))return unavailable('esta fuente no publica movimiento adecuado.');
  const stamp=Date.parse(props.observed_at),age=(now-stamp)/1000;
  if(!Number.isFinite(stamp)||age< -30||age>ageLimit)return unavailable('posición sin fecha reciente.');
  const speed=numeric(props.speed_knots),course=numeric(layer==='vessels'?props.course_deg:props.course_deg??props.heading);
  if(speed===null||course===null||speed<0||speed>(layer==='aircraft'?1500:102.2)||course<0||course>=360)return unavailable('velocidad o rumbo sobre el suelo ausentes.');
  if(speed<.3||(layer==='vessels'&&[1,5,6].includes(Number(props.nav_status_code))))return unavailable('sin desplazamiento publicado.');
  if(layer==='aircraft'&&props.altitude_ft==='ground')return unavailable('aeronave en tierra.');
  if(coordinates.length<2||!coordinates.every(Number.isFinite)||Math.abs(coordinates[0])>180||Math.abs(coordinates[1])>90)return unavailable('coordenadas inválidas.');
  const [lon,lat]=coordinates.map(v=>v*Math.PI/180),bearing=course*Math.PI/180,points:number[][]=[];
  for(let step=0;step<=12;step++){
    const distance=speed*1.852*minutes/60*step/12/6371.0088;
    const latitude=Math.asin(Math.sin(lat)*Math.cos(distance)+Math.cos(lat)*Math.sin(distance)*Math.cos(bearing));
    const longitude=lon+Math.atan2(Math.sin(bearing)*Math.sin(distance)*Math.cos(lat),Math.cos(distance)-Math.sin(lat)*Math.sin(latitude));
    points.push([((longitude*180/Math.PI+540)%360)-180,latitude*180/Math.PI]);
  }
  return {lines:splitDateline(points),minutes,validForMs:Math.min(30000,Math.max(0,(ageLimit-age)*1000)),note:`Proyección +${minutes} min desde la posición recibida · velocidad y rumbo constantes; no es una ruta confirmada.`};
}

export function ageText(value:unknown,now=Date.now()){
  if(!value)return 'Fecha no publicada';const age=(now-Date.parse(String(value)))/1000;
  if(!Number.isFinite(age))return 'Fecha no publicada';if(age< -30)return 'Fecha futura publicada';
  if(age<60)return 'Hace menos de 1 min';if(age<3600)return `Hace ${Math.floor(age/60)} min`;
  if(age<86400)return `Hace ${Math.floor(age/3600)} h`;return `Hace ${Math.floor(age/86400)} días`;
}
