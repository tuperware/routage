// Service worker : rend l'app installable et garde les cartes marines consultées (sw.js?cartes=N).
// cartes=0 : en ligne (internet seul, ce qui est affiché est gardé) ; cartes=1 : les deux (internet, puis cache) ;
// cartes=2 : cache seul ; mo = volume choisi
const REGLAGE = new URL(self.location).searchParams;
const ON = REGLAGE.has('cartes'), SEUL = REGLAGE.get('cartes') === '2';
const CACHE = 'cartes-v1', MAX = (+REGLAGE.get('mo') || 200) * 1024 * 1024;
const tuile = u => /\/\d+\/\d+\/\d+(\.\w+)?$/.test(u.pathname) || /[?&](bbox|tilematrix)=/i.test(u.search);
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
  // Fonds et dangers lus par le calcul de route : toujours demandés, même en « En cache » (le cache seulement sans réseau)
  const url = new URL(e.request.url);
  if (url.searchParams.has('calcul')) {
    url.searchParams.delete('calcul');
    e.respondWith(fetch(e.request).then(async r => {
      if (!SEUL && r.status === 200) e.waitUntil(garder(url.href, r.clone()).catch(() => {}));
      return r;
    }).catch(async err => { const c = await (await caches.open(CACHE)).match(url.href); if (c) return c; throw err; }));
    return;
  }
  if (SEUL) {
    // Une carte absente du cache reste vide ; le style et les polices passent encore par internet
    e.respondWith(caches.open(CACHE).then(c => c.match(e.request)).then(r => r || (tuile(new URL(e.request.url)) ? new Response(null, { status: 404 }) : fetch(e.request))));
    return;
  }
  const reseau = fetch(e.request);
  e.waitUntil(reseau.then(r => r.status === 200 && r.type !== 'opaque' ? garder(e.request, r.clone()) : null).catch(() => {}));
  if (REGLAGE.get('cartes') === '0') { e.respondWith(reseau.then(r => r.clone())); return; }
  e.respondWith((async () => {
    const enCache = () => caches.open(CACHE).then(c => c.match(e.request));
    // Réseau faible : au bout de 6 s, la carte en cache s'il y en a une
    const lent = new Promise(ok => setTimeout(ok, 6000)).then(async () => (await enCache()) || reseau);
    try { return await Promise.race([reseau.then(r => r.clone()), lent]); }
    catch (err) { const c = await enCache(); if (c) return c; throw err; }
  })());
});
