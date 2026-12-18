# PoC - Fuentes

Esta carpeta se puede copiar a un repositorio propio. Incluye el visor en Next.js (App Router, React y TypeScript), los dos workers del navegador, la API FastAPI y los catálogos locales con sus atribuciones en [service/data](service/data/README.md).

## Arquitectura

- **Vercel** sirve la página y el mapa. El servidor de Next.js valida la sesión y reenvía las peticiones HTTP de `/api/*` con una clave de servicio. El navegador mantiene las rutas relativas para consultar datos, traducir noticias y cargar imágenes.
- **FastAPI** se ejecuta desde `service/`. En Vercel usa una función Python. En Docker conserva la caché y los modelos en un volumen. El audio y el espectro de KiwiSDR viajan directamente del navegador a esa API mediante WebSocket. La detección y decodificación se ejecutan en el navegador.
- **Datos**. Los catálogos forman parte de la imagen de la API. Los modelos opcionales de traducción se instalan por separado en el volumen. El repositorio no incluye claves, cachés ni modelos descargados.

## Acceso

La primera vez ejecutá `npm run init:env` desde la raíz con Node.js 22. Genera `.env.local` con el usuario `atlas` y una contraseña aleatoria, y `service/.env` con la misma clave interna que el visor. Si ya existen los archivos, editalos directamente. No subas esos archivos a Git. Los ejemplos sin secretos están en `.env.example` y `service/.env.example`.

Cambiá `ATLAS_USERNAME` y `ATLAS_PASSWORD` en `.env.local` y reiniciá Next.js para cambiar las credenciales locales. En Vercel cambiá las variables en la configuración del proyecto y volvé a desplegar. Los campos de usuario y contraseña admiten hasta 128 y 256 caracteres respectivamente. El acceso queda bloqueado si faltan los valores.

La sesión dura ocho horas y se guarda en una cookie firmada HttpOnly. El botón **Salir** la elimina. El servidor emite una autorización de 45 segundos para iniciar cada conexión de radio. En local, la API permite consultar su estado sin credenciales. Cambiar la contraseña invalida las cookies anteriores. Las conexiones de radio ya abiertas en otros dispositivos siguen activas hasta desconectarse.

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
python -m pip install -r requirements-local.txt
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8001
```

## Publicar en Vercel

El proyecto usa [Vercel Services](https://vercel.com/docs/services) con dos servicios definidos en `vercel.json`. La raíz del proyecto es la del repositorio. El servicio `web` ejecuta Next.js y el servicio `sources` carga `service/main.py` con Python 3.12. El único acceso directo a FastAPI desde el navegador es la ruta de WebSocket de radio, que comprueba el origen y el permiso firmado. Next.js comprueba la sesión en las consultas HTTP.

Configurá estas variables privadas en el proyecto antes de desplegar.

| Variable | Uso |
| --- | --- |
| ATLAS_USERNAME | Usuario de acceso |
| ATLAS_PASSWORD | Contraseña de acceso |
| ATLAS_SERVICE_SECRET | Clave compartida entre servicios, generada con `openssl rand -hex 32` |
| ATLAS_WEB_ORIGINS | Opcional para dominios personalizados de radio. Lista de orígenes HTTPS separados por comas |

Vercel genera `ATLAS_INTERNAL_API` en ejecución mediante un [enlace privado entre servicios](https://vercel.com/docs/services/bindings). No hay que definirla manualmente. `ATLAS_API_ORIGIN` se ignora en Vercel y se conserva para el desarrollo local. Después del despliegue, iniciá sesión y verificá `/api/health` y `/api/layers`. El primero debe devolver `status=ok` y el segundo un objeto con el arreglo `layers`.

En Vercel la caché y los contadores de cuota se guardan en `/tmp` por instancia. Pueden reiniciarse y no constituyen una cuota global. El servicio usa el proveedor de traducción alternativo si no hay modelos locales. Las conexiones de radio están sujetas a la duración de la función y a los permisos del operador. Para ejecutar la traducción local con almacenamiento persistente, usá Docker y ejecutá `docker compose -f service/compose.yaml exec api python scripts/setup_translation.py`.

Usá credenciales distintas en producción y pruebas. Mantené las variables privadas sin prefijo `NEXT_PUBLIC_`. Antes de abrir el servicio al público, limitá los intentos de acceso a `POST /auth/login` en el firewall de Vercel y las solicitudes a la API según tus cuotas. Revisá los permisos de redistribución de cada fuente. La autenticación es de cuenta única, sin registro ni recuperación por correo.

## Pruebas

- `npm run check` y `npm run test:unit` verifican TypeScript y los algoritmos del visor.
- Tras compilar con los valores locales, instalá Chromium con `npx playwright install chromium` y ejecutá `npm run test:ui`. Playwright usa el puerto 8765 y una API local en 8001. Si está apagada, activá antes el entorno Python del servicio para que Playwright pueda iniciarla.
- En `service/`, con el entorno virtual activo, ejecutá `python -m pytest -q` con los valores locales predeterminados.
