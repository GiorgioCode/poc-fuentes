const configured=process.env.ATLAS_API_ORIGIN;
if(process.env.VERCEL && !configured)throw Error('Configurá ATLAS_API_ORIGIN en Vercel antes de compilar.');
const api=new URL(configured||'http://127.0.0.1:8001');
const local=['localhost','127.0.0.1'].includes(api.hostname);
if(api.href!==api.origin+'/' || api.username || api.password ||
  !(api.protocol==='https:'||(!process.env.VERCEL&&local&&api.protocol==='http:')) ||
  (process.env.VERCEL&&local))throw Error('ATLAS_API_ORIGIN debe ser un origen HTTPS sin credenciales ni ruta.');

export default {
  outputFileTracingRoot:process.cwd(),
  poweredByHeader:false,
  devIndicators:false,
  env:{NEXT_PUBLIC_ATLAS_API:api.origin},
  async headers(){
    return [{source:'/:path*',headers:[
      {key:'X-Frame-Options',value:'DENY'},
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'}
    ]}];
  }
};
