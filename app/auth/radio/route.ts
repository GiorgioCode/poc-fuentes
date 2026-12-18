import {authenticated,radioTicket} from '../../../lib/auth';

export async function GET(request:Request){
  if(!await authenticated())return new Response(null,{status:401});
  const id=new URL(request.url).searchParams.get('id')||'';
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(id))return new Response(null,{status:400});
  return Response.json({ticket:radioTicket(id)},{headers:{'Cache-Control':'private, no-store'}});
}
