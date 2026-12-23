// Mapa embutido (precisa de internet). O Leaflet só é buscado quando alguém abre o mapa;
// o "integrity" faz o navegador recusar o arquivo se ele for diferente do original.
const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet';
const INTEGRIDADE = { css: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=', js: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=' };
const TERRITORIO = [-9.6, -40.6];

const buscar = (tag, attrs) => new Promise((ok, erro) => {
  const e = Object.assign(document.createElement(tag), { crossOrigin: 'anonymous', ...attrs, onload: ok });
  e.onerror = () => { e.remove(); erro(new Error('Leaflet não carregou')); };
  document.head.append(e);
});

let carregando = null;
function carregarLeaflet() {
  carregando ||= Promise.all([
    buscar('link', { rel: 'stylesheet', integrity: INTEGRIDADE.css, href: `${LEAFLET}.css` }),
    buscar('script', { integrity: INTEGRIDADE.js, src: `${LEAFLET}.js` }),
  ]).catch(e => { carregando = null; throw e; });
  return carregando;
}

/**
 * Abre o mapa em `caixa`. pontos: [{latitude, longitude, nome, balao}], onde balao é um elemento.
 * semInternet(true/false) avisa quando o fundo não carrega e quando volta. Devolve a função que encerra o mapa.
 */
export function abrirMapa(caixa, pontos, { vista, aoMover, semInternet }) {
  let mapa = null, vivo = true, carregou = false;
  const falhou = () => { if (vivo) semInternet(true); };
  const demora = setTimeout(() => { if (!carregou) falhou(); }, 15000);

  if (!navigator.onLine) falhou();
  else carregarLeaflet().then(() => {
    if (!vivo) return;
    const { L } = window;
    mapa = L.map(caixa);
    mapa.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    if (vista) mapa.setView(vista.centro, vista.zoom);
    else if (pontos.length) mapa.fitBounds(pontos.map(p => [p.latitude, p.longitude]), { padding: [40, 40], maxZoom: 15 });
    else mapa.setView(TERRITORIO, 8);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>',
    }).on('tileload', () => { carregou = true; if (vivo) semInternet(false); })
      .on('tileerror', () => { if (!carregou || !navigator.onLine) falhou(); })
      .addTo(mapa);

    const icone = L.divIcon({
      className: 'pino', iconSize: [40, 48], iconAnchor: [20, 46], popupAnchor: [0, -42],
      html: '<svg viewBox="0 0 40 48" width="40" height="48" aria-hidden="true"><path d="M20 2a17 17 0 0 1 17 17c0 12-17 27-17 27S3 31 3 19A17 17 0 0 1 20 2Z" fill="#C8282D" stroke="#fff" stroke-width="2"/><circle cx="20" cy="19" r="6.5" fill="#fff"/></svg>',
    });
    for (const p of pontos) L.marker([p.latitude, p.longitude], { icon: icone, title: p.nome }).bindPopup(p.balao, { minWidth: 200 }).addTo(mapa);
    mapa.on('moveend', () => { const c = mapa.getCenter(); aoMover({ centro: [c.lat, c.lng], zoom: mapa.getZoom() }); });
  }).catch(falhou);

  return () => { vivo = false; clearTimeout(demora); mapa?.remove(); };
}
