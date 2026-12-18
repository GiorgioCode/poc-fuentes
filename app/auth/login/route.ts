import {NextRequest,NextResponse} from 'next/server';
import {allowedForm,cookieName,duration,matches,newSession} from '../../../lib/auth';

export async function POST(request:NextRequest){
  if(!allowedForm(request))return new Response(null,{status:403});
  if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')||
    Number(request.headers.get('content-length'))>4096)return new Response(null,{status:400});
  const form=new URLSearchParams(await request.text());
  const valid=matches(form.get('username')||'',form.get('password')||'');
  const response=new NextResponse(null,{status:303,headers:{Location:valid?'/':'/login?error=1','Cache-Control':'no-store'}});
  if(valid)response.cookies.set(cookieName,newSession(),{
    httpOnly:true,sameSite:'lax',path:'/',maxAge:duration,
    secure:Boolean(process.env.VERCEL)||request.nextUrl.protocol==='https:'||request.headers.get('origin')?.startsWith('https://')
  });
  return response;
}
