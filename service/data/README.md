# Catálogos locales de cámaras

Descargas originales del **30 de noviembre de 2026**, sin modificar sus registros. Los archivos `.source.json` guardan URL, fecha de descarga, cantidad original y SHA-256. El backend los incorpora a `cctv` cada 30 minutos; este intervalo recarga la copia local y **no descarga nuevas versiones**.

| Archivo | Fuente y atribución | Registros originales |
| --- | --- | ---: |
| `live-environment-streams.geojson` | [Live Environment Streams (William Ricchiuti)](https://github.com/william-ricchiuti/Live-Environment-Streams), datos [CC BY 4.0](https://github.com/william-ricchiuti/Live-Environment-Streams/blob/main/LICENSE). Se conserva además la atribución de cada operador. | 6.903 |
| `argus-cameras.geojson` | [Argus (GoSlowPoke168)](https://github.com/GoSlowPoke168/Argus), [licencia del proyecto](https://github.com/GoSlowPoke168/Argus/blob/master/LICENSE). Cada medio pertenece a su proveedor; el identificador `source` se conserva como proveedor publicado. Exportación declarada: 24 de julio de 2026. | 229.308 |

La normalización valida puntos WGS84 y URLs HTTP/HTTPS públicas. Se excluyen registros sin coordenadas válidas o sin un enlace público utilizable. Se unifican medios con la misma URL, normalizando el nombre de host, el puerto predeterminado y el fragmento; no se eliminan parámetros ni se deduplica por cercanía o nombre. Las cámaras con diferentes medios pueden seguir apareciendo en la misma posición.

Live Environment Streams conserva `coordinates_quality`, `last_verified`, `attribution`, operador y resolución. Las posiciones de ciudad o país se identifican como aproximadas. La verificación publicada por el catálogo no se presenta como fecha de captura ni comprobación actual de reproducción.

Argus conserva el identificador original, proveedor, región publicada y fecha de exportación. Los países sin código ISO válido aparecen como país no especificado, conservando el texto original en el detalle. No se afirma precisión de montaje cuando el catálogo no la especifica. `directEligible=false`, páginas iframe y formatos especiales como `txdot-json` se ofrecen como enlace externo. No se agregan destinos al proxy del backend.

HLS y MP4 usan el reproductor de video; MJPEG usa una imagen de flujo continuo, sin recargas periódicas ni parámetros adicionales. Se conectan al pulsar el icono de una cámara en una ventana flotante arrastrable; pueden coexistir varias cámaras y receptores KiwiSDR, con limpieza independiente al cerrar. El tamaño se adapta a la resolución publicada y a las dimensiones reales del medio. **INFO** revela sus metadatos. Las páginas y medios pueden rechazar integración, CORS o acceso; siempre se ofrece el enlace original. No se descargan videos ni imágenes al importar los catálogos.

El mapa recibe únicamente coordenadas, ID y nombre; el endpoint `/api/cameras/{id}` entrega los metadatos completos al abrir un punto.

Para actualizar una copia, reemplazar el GeoJSON desde la URL de su `.source.json`, registrar su nueva procedencia y reiniciar después de invalidar únicamente las cachés CCTV (`layer-cctv.json` y las entradas `camera-source-*` correspondientes). No borrar toda `.cache`, que también contiene cuotas y límites de consulta de otras fuentes.
