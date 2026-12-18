import {request} from '@playwright/test';
import {loadEnvFile} from 'node:process';
import {existsSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';

export default async function setup(){
  if(existsSync('.env.local'))loadEnvFile('.env.local');
  const origin='http://127.0.0.1:8765';
  const client=await request.newContext({baseURL:origin});
  const response=await client.post('/auth/login',{headers:{origin},maxRedirects:0,
    form:{username:process.env.ATLAS_USERNAME,password:process.env.ATLAS_PASSWORD}});
  if(response.status()!==303||response.headers().location!=='/')throw Error('Falló el inicio de sesión de prueba.');
  mkdirSync('artifacts',{recursive:true});
  writeFileSync('artifacts/session.json',JSON.stringify(await client.storageState()),{mode:0o600});
  await client.dispose();
  return ()=>unlinkSync('artifacts/session.json');
}
