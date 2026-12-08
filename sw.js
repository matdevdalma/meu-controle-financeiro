'use strict';
/*
 * Service worker: guarda os arquivos do app para abrir sem internet.
 * NÃO guarda seus dados financeiros: as chamadas ao Firebase (outro domínio) passam direto.
 * Mudou algum arquivo do app? Aumente a versão abaixo para o celular baixar de novo.
 */
const CACHE = 'meu-controle-financeiro-v2';
const FILES = [
  './', 'index.html', 'css/style.css',
  'js/config.js', 'js/money.js', 'js/engine.js', 'js/vault.js', 'js/cloud.js',
  'js/storage.js', 'js/charts.js', 'js/app.js', 'js/account.js', 'privacidade.html',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// rede primeiro (pega a versão nova quando tem internet); sem internet, usa o que está guardado
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
