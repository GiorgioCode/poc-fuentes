import type {Map as GLMap} from 'maplibre-gl';

// One vector definition per subject, shared by the map and its legend.
// Drawn locally: no icon font, image download or emoji rendering dependency.
const symbols: Record<string, {label: string; path: string}> = {
  cctv: {label: 'Cámara', path: 'M3 7H16V18H3Z M16 10L22 7V18L16 15 M6 5H12'},
  kiwisdr: {label: 'Antena de radio', path: 'M12 8L7 22H17Z M12 8V3 M9 16H15 M6 5Q2 9 6 13 M18 5Q22 9 18 13 M3 2Q-3 9 3 16 M21 2Q27 9 21 16'},
  aircraft: {label: 'Aeronave', path: 'M12 2L14 4V9L22 14V17L14 14V19L17 21V23L12 21L7 23V21L10 19V14L2 17V14L10 9V4Z'},
  satellites: {label: 'Satélite', path: 'M9 7L17 15L13 19L5 11Z M5 11L1 7L5 3L9 7 M17 15L21 19L17 23L13 19 M3 5L7 9 M15 17L19 21 M14 4L20 10 M16 2Q22 2 22 8 M12 12L17 7'},
  satnogs: {label: 'Estación satelital', path: 'M4 5Q2 17 15 17Z M8 10L17 2 M15 17L19 22H7L11 17 M18 4Q22 7 20 10'},
  earthquakes: {label: 'Onda sísmica', path: 'M2 12H6L9 4L13 21L16 9L18 12H22 M3 4H5 M19 20H21'},
  power: {label: 'Central eléctrica', path: 'M2 22V12L8 8V12L14 8V12H22V22Z M17 12V3H21V12 M9 15L7 18H11L9 21 M3 22H23'},
  trains: {label: 'Tren', path: 'M6 2H18L20 5V18H4V5Z M7 6H17V12H7Z M8 15H8.1 M16 15H16.1 M7 18L3 23 M17 18L21 23 M5 21H19'},
  vessels: {label:'Buque AIS',path:'M12 1L18 7V20L12 23L6 20V7Z M9 10H15V16H9Z M12 4V8'},
  weather: {label: 'Alerta meteorológica', path: 'M5 15Q0 14 3 9Q4 7 7 8Q8 2 14 4Q18 4 18 8Q24 7 23 12Q23 15 20 15 M14 10L9 17H14L10 23'},
  night: {label: 'Noche', path: 'M17 2A10 10 0 1 0 22 17A10 10 0 0 1 17 2Z'},
  modis: {label: 'Imagen satelital', path: 'M2 3H22V21H2Z M2 15L8 9L16 21 M12 16L17 11L22 16 M17 7H17.1'},
  nightlights: {label: 'Luces nocturnas', path: 'M3 22V10H9V22 M9 22V3H16V22 M16 22V13H22V22 M11 7H14 M11 11H14 M11 15H14 M5 14H7 M18 17H20'},
  gdelt: {label: 'Acontecimiento en noticias', path: 'M3 3H18V20H3Z M18 7H22V20H18 M6 6H15 M6 10H10V14H6Z M13 10H15 M13 14H15 M6 17H15'},
  ioda: {label: 'Anomalía de red', path: 'M2 3H8V9H2Z M16 3H22V9H16Z M9 17H15V23H9Z M5 9V13H10 M14 13H19V9 M12 13V17 M10 10L14 16 M14 10L10 16'},
  wikidata: {label: 'Entidades relacionadas', path: 'M9 3H15V9H9Z M1 17H7V23H1Z M17 17H23V23H17Z M12 9V13 M4 17V13H20V17'},
  kev: {label: 'Vulnerabilidad conocida', path: 'M12 2L22 6V12Q22 18 12 23Q2 18 2 12V6Z M12 7V14 M12 18H12.1'},
  spaceweather: {label: 'Meteorología espacial', path: 'M8 7H16V15H8Z M12 2V4 M12 18V22 M2 11H5 M19 11H22 M4 3L6 5 M18 17L21 20 M20 3L18 5 M6 17L3 20 M11 8L9 12H13L11 15'},
};

function symbol(id: string) {
  return symbols[id] ?? {label: 'Ubicación', path: 'M12 2L22 12L12 22L2 12Z'};
}

function safeColor(color: string) {
  return /^#[0-9a-f]{6}$/i.test(color) ? color : '#ffffff';
}

export function legendIcon(id: string, color: string, iconId=id): HTMLImageElement {
  const icon = symbol(iconId);
  const image = document.createElement('img');
  image.className = 'layer-symbol';
  image.alt = '';
  image.title = icon.label;
  image.dataset.symbol = id;
  image.width = image.height = 24;
  image.src = 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 30 30"><path d="${icon.path}" fill="none" stroke="${safeColor(color)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  );
  return image;
}

export function registerMarker(map: GLMap, id: string, color: string, iconId=id) {
  const point = `marker-${id}`, cluster = `marker-${id}-cluster`;
  for (const [name, grouped] of [[point, false], [cluster, true]] as const) {
    if (map.hasImage(name)) continue;
    const canvas = document.createElement('canvas');
    const width = grouped ? id==='gdelt'?104:72 : 36, height = grouped ? 40 : 36;
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('El navegador no permite dibujar los símbolos del mapa');
    ctx.scale(2, 2);
    ctx.lineJoin = ctx.lineCap = 'round';
    if (grouped) {
      ctx.beginPath();
      ctx.roundRect(2, 3, width - 4, height - 6, 8);
      ctx.fillStyle = '#0b1b29';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = safeColor(color);
      ctx.stroke();
      ctx.translate(8, 8);
    } else {
      ctx.translate(6, 6);
    }
    const path = new Path2D(symbol(iconId).path);
    ctx.strokeStyle = '#07121c';
    ctx.lineWidth = 5.5;
    ctx.stroke(path);
    ctx.strokeStyle = safeColor(color);
    ctx.lineWidth = 2.2;
    ctx.stroke(path);
    map.addImage(name, ctx.getImageData(0, 0, canvas.width, canvas.height), {pixelRatio: 2});
  }
  return {point, cluster};
}
