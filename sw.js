'use strict';
/*
 * Service worker: guarda os arquivos do app para abrir sem internet.
 * NÃO guarda seus dados financeiros: as chamadas ao Firebase (outro domínio) passam direto.
 * Mudou algum arquivo do app? Aumente a versão abaixo para o celular baixar de novo.
 */
const CACHE = 'meu-controle-financeiro-v5';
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

// Só cuida dos arquivos DESTE app. Sem isso, num endereço compartilhado (ex.: 127.0.0.1:3000,
// onde abrem vários projetos) ele respondia qualquer link com o app e mostrava os dados nele.
const APP_URLS = new Set(FILES.map((f) => new URL(f, self.registration.scope).href));

// rede primeiro (pega a versão nova quando tem internet); sem internet, usa o que está guardado
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  url.search = '';
  url.hash = '';
  if (!APP_URLS.has(url.href)) return; // outro site/projeto: o navegador resolve sozinho
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }) // sempre confere com o servidor: nada de versão velha
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(url.href, copy));
        }
        return res;
      })
      .catch(() => caches.match(url.href).then((r) => r || Response.error())),
  );
});
