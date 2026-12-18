import {projectTitle} from '../title';
import {redirect} from 'next/navigation';
import {authenticated,configured} from '../../lib/auth';
import './login.css';

export default async function Login({searchParams}:{searchParams:Promise<{error?:string}>}){
  if(await authenticated())redirect('/');
  const {error}=await searchParams;
  return <main className="login-screen">
    <section aria-labelledby="login-title">
      <div className="login-brand"><span aria-hidden="true">◎</span> {projectTitle}</div>
      <h1 id="login-title">Iniciar sesión</h1>
      <form method="post" action="/auth/login">
        <label>Usuario<input name="username" autoComplete="username" required maxLength={128}/></label>
        <label>Contraseña<input name="password" type="password" autoComplete="current-password" required maxLength={256}/></label>
        {!configured?<p role="alert">Falta configurar el acceso en el servidor.</p>:
          error?<p role="alert">Usuario o contraseña incorrectos.</p>:null}
        <button disabled={!configured} type="submit">Ingresar al visor</button>
      </form>
    </section>
  </main>;
}
