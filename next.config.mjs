// Vercel provides a private service binding at runtime. Radio uses the page origin.
const configured=process.env.VERCEL ? undefined : process.env.ATLAS_API_ORIGIN;
const api=new URL(configured||'http://127.0.0.1:8001');
const local=['localhost','127.0.0.1'].includes(api.hostname);
if(api.href!==api.origin+'/' || api.username || api.password ||
  !(api.protocol==='https:'||(local&&api.protocol==='http:')))throw Error('ATLAS_API_ORIGIN debe ser un origen HTTPS sin credenciales ni ruta.');

export default {
  outputFileTracingRoot:process.cwd(),
  poweredByHeader:false,
  devIndicators:false,
  env:{NEXT_PUBLIC_ATLAS_API:process.env.VERCEL?'':api.origin},
  async headers(){
    return [{source:'/:path*',headers:[
      {key:'X-Frame-Options',value:'DENY'},
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'}
    ]}];
  }
};
