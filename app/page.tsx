import {projectTitle} from './title';
import {authenticated} from '../lib/auth';
import {redirect} from 'next/navigation';
import Visor from './visor';

export default async function Page() {
  if(!await authenticated())redirect('/login');
  return <>
  <header className="topbar">
    <button disabled id="menu-toggle" className="icon-button" aria-label="Mostrar u ocultar capas" aria-expanded="true">☰</button>
    <a className="brand" href="/" aria-label={projectTitle}><span className="brand-symbol" aria-hidden="true">◎</span>{projectTitle}</a>
    <div className="top-actions"><time id="clock"></time><button disabled id="about-button">Fuentes y cobertura</button><form action="/auth/logout" method="post"><button type="submit" aria-label="Cerrar sesión">Salir</button></form></div>
  </header>
  <main>
    <aside id="sidebar" aria-label="Catálogo de capas">
      <div className="sidebar-heading"><h1>Fuentes por tema</h1></div>
      <label className="search"><span aria-hidden="true">⌕</span><input id="layer-search" type="search" placeholder="Buscar tema, capa o proveedor…" aria-label="Buscar capas"/></label>
      <div className="selection"><span id="selection-count" role="status">0 capas seleccionadas</span><button id="clear-layers">Desactivar todas</button></div>
      <button id="news-trends-button" className="news-trends-launch">Información y noticias</button>
      <div id="tree-actions" hidden><button id="expand-tree">Expandir todo</button><button id="collapse-tree">Contraer todo</button></div>
      <div id="layer-list"><p className="muted">Cargando catálogo…</p></div>
      <footer className="sidebar-footer">Mapa base: <b id="basemap-name">OpenStreetMap</b></footer>
    </aside>
    <section id="map-region" aria-label="Mapa mundial interactivo">
      <div id="map"></div>
      <div className="map-tools"><label className="basemap-control" htmlFor="basemap-select">Mapa base <select id="basemap-select" aria-label="Mapa base"></select></label><button id="world-view">Vista mundial</button><button id="south-view">Sudamérica</button><span id="basemap-status" className="basemap-status" role="status" hidden></span></div>
      <div id="map-message" className="map-message" role="status" hidden></div>
      <div className="map-status"><span id="active-status">Preparando visor</span><span id="coordinates">Coordenadas WGS84</span></div>
    </section>
    <aside id="details" aria-label="Detalles y reproducción" hidden>
      <div className="detail-top"><span id="detail-kind" className="eyebrow">INFORMACIÓN</span><button id="close-details" className="icon-button" aria-label="Cerrar detalles y detener reproducción">×</button></div>
      <div id="detail-content"></div>
    </aside>
  </main>
  <dialog id="about" aria-labelledby="about-title">
    <button id="close-about" className="icon-button" aria-label="Cerrar">×</button>
    <h2 id="about-title">Fuentes y cobertura</h2>
    <p>Mapas base: OpenStreetMap, OpenTopoMap/SRTM, Esri World Imagery e IGN.</p>
    <p>La cobertura y la disponibilidad dependen de cada proveedor. Las posiciones satelitales son estimaciones orbitales.</p>
  </dialog>
    <Visor />
  </>;
}
