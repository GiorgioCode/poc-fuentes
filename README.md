# PoC - Fuentes

Esta carpeta se puede copiar a un repositorio propio. Incluye el visor en Next.js (App Router, React y TypeScript), los dos workers del navegador, la API FastAPI y los catálogos locales con sus atribuciones en [service/data](service/data/README.md).

## Arquitectura

- **Vercel** sirve la página y el mapa. El servidor de Next.js valida la sesión y reenvía las peticiones HTTP de `/api/*` con una clave de servicio. El navegador mantiene las rutas relativas para consultar datos, traducir noticias y cargar imágenes.
- **Un servidor persistente** ejecuta `service/` con un proceso Uvicorn. Conserva caché, cuotas, sesiones y modelos. El audio y el espectro de KiwiSDR viajan directamente del navegador a esa API mediante WebSocket. La detección y decodificación se ejecutan en el navegador.
- **Datos**. Los catálogos forman parte de la imagen de la API. Los modelos opcionales de traducción se instalan por separado en el volumen. El repositorio no incluye claves, cachés ni modelos descargados.

## Acceso

La primera vez ejecutá `npm run init:env` desde la raíz con Node.js 22. Genera `.env.local` con el usuario `atlas` y una contraseña aleatoria, y `service/.env` con la misma clave interna que el visor. Si ya existen los archivos, editalos directamente. No subas esos archivos a Git. Los ejemplos sin secretos están en `.env.example` y `service/.env.example`.

Cambiá `ATLAS_USERNAME` y `ATLAS_PASSWORD` en `.env.local` y reiniciá Next.js para cambiar las credenciales locales. En Vercel cambiá las variables en la configuración del proyecto y volvé a desplegar. Los campos de usuario y contraseña admiten hasta 128 y 256 caracteres respectivamente. El acceso queda bloqueado si faltan los valores.

La sesión dura ocho horas y se guarda en una cookie firmada HttpOnly. El botón **Salir** la elimina. El servidor emite una autorización de 45 segundos para iniciar cada conexión de radio. La API sólo deja público su endpoint directo de salud. Cambiar la contraseña invalida las cookies anteriores. Las conexiones de radio ya abiertas en otros dispositivos siguen activas hasta desconectarse.

## Probar en local

Usá Node.js 22 y Docker Compose v2.24 o posterior. Desde esta carpeta ejecutá lo siguiente.

```sh
docker compose -f service/compose.yaml up -d --build
npm ci
npm run build
npm start -- -H 127.0.0.1
```

Abrí [el visor](http://127.0.0.1:3000) y [el estado de la API](http://127.0.0.1:3000/api/health). La API escucha en el puerto 8001. Para desarrollo, usá `npm run dev` en lugar de iniciar la compilación de producción. Para detener la API ejecutá `docker compose -f service/compose.yaml down`. El volumen queda guardado.

Si preferís Python 3.12 sin Docker, levantá la API en otra terminal con estos comandos y seguí los mismos pasos de npm.

```sh
cd service
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8001
```

## Publicar

1. Elegí los dominios del visor y la API. Por ejemplo, `atlas.example.org` y `api.example.org`. En el servidor de la API, copiá `service/.env.example` a `service/.env`. Configurá los dominios y la clave interna de la tabla. Guardá las claves de los proveedores únicamente en el servicio.
2. Desde el servidor, dentro de `service/`, ejecutá `docker compose up -d --build`. Publicá el puerto local 8001 detrás de un proxy HTTPS que preserve el Host y admita WebSocket. Con Caddy podés usar [el ejemplo incluido](service/Caddyfile.example). Si usás un proveedor de contenedores, indicá `service/` como contexto, montá un volumen con permisos de escritura para el usuario atlas en `/state` y configurá las variables en el proveedor. Mantené una sola réplica para que las cuotas y las sesiones se compartan correctamente.
3. Verificá `https://api.example.org/api/health`. Para habilitar traducción local al español ejecutá `docker compose exec api python scripts/setup_translation.py` una vez con acceso a Internet. Reservá varios GB para los modelos, descargas y cachés. En instalación Python ejecutá el mismo script dentro del entorno virtual.
4. Importá el repositorio en Vercel. Elegí como **Root Directory** la carpeta que contiene este README y `next.config.mjs`. Si subiste sólo esta carpeta, usá la raíz. Elegí Next.js, Node.js 22 y configurá las cuatro variables del visor antes de compilar. El proyecto incluye `vercel.json` y el archivo de bloqueo de npm.
5. Publicá, iniciá sesión y comprobá `/api/health`, `/api/layers`, el árbol de fuentes, una cámara y el audio de una estación con cupo. Si el dominio definitivo del visor cambia, actualizá `ATLAS_WEB_ORIGINS` y recreá la API con `docker compose up -d`. Si cambia el dominio de la API, volvé a compilar en Vercel.

| Dónde | Variable | Valor de ejemplo |
| --- | --- | --- |
| Vercel | ATLAS_USERNAME | Usuario elegido |
| Vercel | ATLAS_PASSWORD | Contraseña larga y exclusiva |
| Vercel y API | ATLAS_SERVICE_SECRET | Misma clave privada en ambos, generada con `openssl rand -hex 32` |
| Vercel | ATLAS_API_ORIGIN | https://api.example.org |
| API | ATLAS_API_HOSTS | api.example.org,127.0.0.1,localhost |
| API | ATLAS_WEB_ORIGINS | https://atlas.example.org,https://mi-atlas.vercel.app |

El origen de la API es público y se incorpora al código del navegador al compilar. Usá sólo esquema y dominio, sin ruta, credenciales ni secretos. Cada vista previa de Vercel que necesite radio requiere su origen exacto en la lista. Los operadores de cámaras y radio pueden restringir conexiones desde centros de datos o navegadores HTTPS.

Usá credenciales distintas en producción y pruebas. Mantené las variables privadas sin prefijo `NEXT_PUBLIC_`. Antes de abrir el servicio al público, limitá los intentos de acceso a `POST /auth/login` en el firewall de Vercel y las solicitudes a la API según tus cuotas. Revisá los permisos de redistribución de cada fuente. La autenticación es de cuenta única, sin registro ni recuperación por correo.

## Pruebas

- `npm run check` y `npm run test:unit` verifican TypeScript y los algoritmos del visor.
- Tras compilar con los valores locales, instalá Chromium con `npx playwright install chromium` y ejecutá `npm run test:ui`. Playwright usa el puerto 8765 y una API local en 8001. Si está apagada, activá antes el entorno Python del servicio para que Playwright pueda iniciarla.
- En `service/`, con el entorno virtual activo, ejecutá `python -m pytest -q` con los valores locales predeterminados.
