import {NextResponse} from 'next/server';
import {allowedForm,cookieName} from '../../../lib/auth';

export async function POST(request:Request){
  if(!allowedForm(request))return new Response(null,{status:403});
  const response=new NextResponse(null,{status:303,headers:{Location:'/login','Cache-Control':'no-store'}});
  response.cookies.delete(cookieName);
  return response;
}
