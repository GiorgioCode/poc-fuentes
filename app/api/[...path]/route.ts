import {authenticated,serviceSecret} from '../../../lib/auth';

export const maxDuration=120;
async function forward(request:Request){
  const headers=new Headers({'Cache-Control':'private, no-store'});
  if(!await authenticated())return Response.json({detail:'Sesión vencida.'},{status:401,headers});
  const incoming=new URL(request.url);
  const target=new URL(process.env.NEXT_PUBLIC_ATLAS_API!);
  target.pathname=incoming.pathname;
  target.search=incoming.search;
  const post=request.method==='POST';
  if(post&&request.headers.get('sec-fetch-site')==='cross-site')return new Response(null,{status:403});
  try{
    const upstream=await fetch(target,{
      method:request.method,redirect:'error',cache:'no-store',signal:request.signal,
      headers:{'Authorization':'Bearer '+serviceSecret,'Content-Type':'application/json'},
      body:post?await request.arrayBuffer():undefined
    });
    headers.set('Content-Type',upstream.headers.get('content-type')||'application/octet-stream');
    return new Response(upstream.body,{status:upstream.status,headers});
  }catch{
    return Response.json({detail:'Servicio no disponible.'},{status:502,headers});
  }
}
export {forward as GET,forward as POST};
