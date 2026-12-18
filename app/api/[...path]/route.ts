import {authenticated,serviceSecret} from '../../../lib/auth';

export const maxDuration=120;
async function forward(request:Request){
  const headers=new Headers({'Cache-Control':'private, no-store'});
  if(!await authenticated())return Response.json({detail:'Sesión vencida.'},{status:401,headers});
  const incoming=new URL(request.url);
  const base=process.env.ATLAS_INTERNAL_API||process.env.NEXT_PUBLIC_ATLAS_API;
  const unavailable=()=>Response.json({detail:'API de fuentes no configurada.'},{status:503,headers});
  if(!base)return unavailable();
  const target=new URL(base);
  if(target.origin===incoming.origin)return unavailable();
  target.pathname=target.pathname.replace(/\/$/,'')+incoming.pathname;
  target.search=incoming.search;
  const post=request.method==='POST';
  if(post&&request.headers.get('sec-fetch-site')==='cross-site')return new Response(null,{status:403});
  try{
    const upstream=await fetch(target,{
      method:request.method,redirect:'error',cache:'no-store',signal:request.signal,
      headers:{'Authorization':'Bearer '+serviceSecret,'Content-Type':'application/json'},
      body:post?await request.arrayBuffer():undefined
    });
    if(upstream.status===401||upstream.status===403){
      return Response.json({detail:'La API de fuentes rechazó la conexión del servidor.'},{status:502,headers});
    }
    headers.set('Content-Type',upstream.headers.get('content-type')||'application/octet-stream');
    return new Response(upstream.body,{status:upstream.status,headers});
  }catch{
    return Response.json({detail:'Servicio no disponible.'},{status:502,headers});
  }
}
export {forward as GET,forward as POST};
