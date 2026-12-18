import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {cookies} from 'next/headers';

export const cookieName='atlas_session';
export const duration=8*60*60;
export const serviceSecret=process.env.ATLAS_SERVICE_SECRET||'';
const username=process.env.ATLAS_USERNAME||'';
const password=process.env.ATLAS_PASSWORD||'';
export const configured=Boolean(username&&password&&serviceSecret.length>=32);
const digest=(value:string)=>createHash('sha256').update(value).digest();
const signature=(token:string)=>createHmac('sha256',serviceSecret)
  .update(JSON.stringify(['session',username,password,token])).digest('hex');

export function matches(user:string,pass:string){
  return configured&&timingSafeEqual(digest(JSON.stringify([user,pass])),digest(JSON.stringify([username,password])));
}
export function newSession(){
  const token=(Date.now()+duration*1000)+'.'+randomBytes(16).toString('hex');
  return token+'.'+signature(token);
}
export async function authenticated(){
  const value=(await cookies()).get(cookieName)?.value;
  if(!configured||!value||!/^\d{13}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(value))return false;
  const [expires,nonce,mac]=value.split('.');
  return Number(expires)>Date.now()&&timingSafeEqual(Buffer.from(mac),Buffer.from(signature(expires+'.'+nonce)));
}
export function radioTicket(id:string){
  const expires=Math.floor(Date.now()/1000)+45;
  const mac=createHmac('sha256',serviceSecret).update('radio:'+id+':'+expires).digest('hex');
  return expires+'.'+mac;
}
export function allowedForm(request:Request){
  const origin=request.headers.get('origin');
  if(!origin)return false;
  try{return new URL(origin).host===request.headers.get('host')&&request.headers.get('sec-fetch-site')!=='cross-site';}
  catch{return false;}
}
