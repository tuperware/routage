// Service worker : rend l'app installable. Si « Cartes en cache » est activé (sw.js?cartes=1),
// les cartes marines consultées sont gardées : internet d'abord, le cache quand le réseau manque.
const ON = new URL(self.location).searchParams.has('cartes');
const CACHE = 'cartes-v1', MAX = 200 * 1024 * 1024;
const HOTES = ['tiles.openwaters.io', 'tiles.openseamap.org', 'ows.emodnet-bathymetry.eu', 'data.geopf.fr', 'ideihm.covam.es',
  'gis.charttools.noaa.gov', 'idem.marinha.mil.br', 'cache.kartverket.no', 'julkinen.traficom.fi', 'gis.lmi.is',
  'geokatalog.sjofartsverket.se', 'enc.hidrografico.pt', 'tiles.arcgis.com', 'egisp.dfo-mpo.gc.ca'];
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

let ajouts = 0;
// Au-delà du plafond, les cartes les plus anciennes partent
async function elaguer(c) {
  const l = await c.matchAll(), k = await c.keys();
  let total = l.reduce((s, r) => s + (+r.headers.get('x-taille') || 0), 0);
  for (let i = 0; total > MAX * 0.9 && i < k.length; i++) { total -= +l[i].headers.get('x-taille') || 0; await c.delete(k[i]); }
}
async function garder(req, rep) {
  const b = await rep.blob(), h = new Headers(rep.headers), c = await caches.open(CACHE);
  h.set('x-taille', b.size);
  await c.put(req, new Response(b, { status: 200, headers: h }));
  if (++ajouts % 200 === 0) await elaguer(c);
}

self.addEventListener('fetch', e => {
  if (!ON || e.request.method !== 'GET' || !HOTES.includes(new URL(e.request.url).hostname)) return;
  const reseau = fetch(e.request);
  e.waitUntil(reseau.then(r => r.status === 200 && r.type !== 'opaque' ? garder(e.request, r.clone()) : null).catch(() => {}));
  e.respondWith((async () => {
    const enCache = () => caches.open(CACHE).then(c => c.match(e.request));
    // Réseau faible : au bout de 6 s, la carte en cache s'il y en a une
    const lent = new Promise(ok => setTimeout(ok, 6000)).then(async () => (await enCache()) || reseau);
    try { return await Promise.race([reseau.then(r => r.clone()), lent]); }
    catch (err) { const c = await enCache(); if (c) return c; throw err; }
  })());
});
