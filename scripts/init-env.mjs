import {randomBytes} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
if(existsSync('.env.local')||existsSync('service/.env')){
  throw Error('Ya hay configuración local. Editá los archivos existentes para no sobrescribirlos.');
}
const secret=randomBytes(32).toString('hex');
for(const [file,example] of [['.env.local','.env.example'],['service/.env','service/.env.example']]){
  const values=readFileSync(example,'utf8').replace('ATLAS_SERVICE_SECRET=', 'ATLAS_SERVICE_SECRET='+secret)
    .replace('ATLAS_USERNAME=', 'ATLAS_USERNAME=atlas')
    .replace('ATLAS_PASSWORD=', 'ATLAS_PASSWORD='+randomBytes(18).toString('base64url'));
  writeFileSync(file,values,{mode:0o600,flag:'wx'});
}
console.log('Usuario y contraseña en .env.local. Ambos servicios tienen la misma clave interna.');
