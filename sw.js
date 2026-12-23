// Guarda o app inteiro no aparelho. Ao publicar qualquer mudança, aumente o número da versão.
const VERSAO = 'ees-v2';
const ARQUIVOS = ['./', 'index.html', 'app.css', 'manifest.webmanifest', 'js/app.js', 'js/regras.js', 'js/dados.js', 'js/planilha.js', 'js/mapa.js',
  'img/cesol.png', 'img/adesba.png', 'img/icone-192.png', 'img/icone-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS.map(a => new Request(a, { cache: 'reload' })))));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(l => Promise.all(l.filter(n => n.startsWith('ees-') && n !== VERSAO).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', e => { if (e.data === 'ativar') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const alvo = e.request.mode === 'navigate' ? 'index.html' : e.request;
  e.respondWith(caches.open(VERSAO).then(c => c.match(alvo, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
