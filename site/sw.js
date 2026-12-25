// Service worker : rend l'app installable et garde les cartes marines consultées (sw.js?cartes=N).
// cartes=0 : en ligne (internet seul, ce qui est affiché est gardé) ; cartes=1 : les deux (internet, puis cache) ;
// cartes=2 : cache seul ; mo = volume choisi
// L'application elle-même est aussi gardée (cache « appli-v1 »), pour s'ouvrir sans internet.
const REGLAGE = new URL(self.location).searchParams;
const ON = REGLAGE.has('cartes'), SEUL = REGLAGE.get('cartes') === '2';
const CACHE = 'cartes-v1', MAX = (+REGLAGE.get('mo') || 200) * 1024 * 1024;
const tuile = u => /\/\d+\/\d+\/\d+(\.\w+)?$/.test(u.pathname) || /[?&](bbox|tilematrix)=/i.test(u.search);
const HOTES = ['tiles.openwaters.io', 'tiles.openseamap.org', 'ows.emodnet-bathymetry.eu', 'data.geopf.fr', 'ideihm.covam.es',
  'gis.charttools.noaa.gov', 'idem.marinha.mil.br', 'cache.kartverket.no', 'julkinen.traficom.fi', 'gis.lmi.is',
  'geokatalog.sjofartsverket.se', 'enc.hidrografico.pt', 'tiles.arcgis.com', 'egisp.dfo-mpo.gc.ca'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(preparer().catch(() => {})); });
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

// ---------- L'application elle-même ----------
const APPLI = 'appli-v1';
const OFM = 'https://tiles.openfreemap.org', OW = 'https://tiles.openwaters.io';
// Ce qui ne change jamais à adresse égale : le cache d'abord
const fige = u => u.hostname === 'unpkg.com' || u.hostname === 'cdn.fontshare.com';
const appli = u => (u.origin === self.location.origin && !/\/sauvegarde\/|\/sw\.js$/.test(u.pathname)) || fige(u)
  || u.hostname === 'api.fontshare.com'
  || (u.origin === OFM && (/^\/(styles|fonts|sprites)\//.test(u.pathname) || u.pathname === '/planet'))
  || (u.origin === OW && /^\/seamap\/(style\.json$|sprites\/)/.test(u.pathname));
const demander = req => new URL(req.url || req, self.location).origin === self.location.origin
  ? fetch(req) : fetch(req.url || req, { mode: 'cors', credentials: 'omit' });
// La page est gardée sous une seule adresse ; une nouvelle version d'un fichier remplace l'ancienne
async function ranger(cle, rep) {
  const c = await caches.open(APPLI), u = new URL(cle, self.location);
  await c.put(cle, rep);
  if (u.origin === self.location.origin && u.search) {
    for (const k of await c.keys()) { const v = new URL(k.url); if (v.pathname === u.pathname && v.origin === u.origin && v.search !== u.search) await c.delete(k); }
  }
}
async function servir(e, url) {
  const req = e.request, page = req.mode === 'navigate';
  const cle = page ? new URL('./', self.location).href : url.href;
  const c = await caches.open(APPLI), garde = await c.match(cle);
  if (garde && fige(url)) return garde;
  const reseau = demander(req).then(r => {
    if (r.ok) e.waitUntil(ranger(cle, r.clone()).catch(() => {}));
    return r;
  });
  e.waitUntil(reseau.catch(() => {}));
  // Réseau faible : au bout de 5 s, la copie gardée
  const lent = new Promise(ok => setTimeout(ok, 5000)).then(() => garde || reseau);
  try { return await Promise.race([reseau.then(r => r.clone()), lent]); }
  catch (err) {
    // Sans réseau : la copie exacte, sinon une version précédente du même fichier
    const r = garde || (url.origin === self.location.origin && await c.match(url.href, { ignoreSearch: true }));
    if (r) return r;
    throw err;
  }
}
// À l'installation : la page, ses fichiers, les polices et la description du fond de carte
async function preparer() {
  const c = await caches.open(APPLI);
  const prendre = async (a, frais) => {
    const u = new URL(a, self.location).href, deja = !frais && await c.match(u);
    if (deja) return deja.text();
    // « text/html » : dans l'application Android, la page est ainsi préparée comme à l'ouverture
    const r = await demander(frais ? new Request(u, { headers: { Accept: 'text/html' } }) : u);
    if (!r.ok) return '';
    const copie = r.clone(); await ranger(u, r); return copie.text();
  };
  const html = await prendre('./', true);
  const liens = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'))
    .filter(a => a !== 'https://api.fontshare.com');
  await Promise.allSettled(liens.map(async a => {
    const texte = await prendre(a);
    if (a.includes('fontshare.com/v2/css')) await Promise.allSettled([...texte.matchAll(/url\(['"]?([^'")]+\.woff2)/g)].map(m => prendre(new URL(m[1], new URL(a, self.location)).href)));
  }));
  const polices = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'].map(f => `${OFM}/fonts/${encodeURIComponent(f)}/0-255.pbf`);
  const lutins = [`${OFM}/sprites/ofm_f384/ofm`, `${OW}/seamap/sprites/freenauticalchart`]
    .flatMap(b => ['.json', '.png', '@2x.json', '@2x.png'].map(x => b + x));
  await Promise.allSettled([`${OFM}/styles/positron`, `${OFM}/planet`, `${OW}/seamap/style.json`, 'land/index.json', ...polices, ...lutins].map(a => prendre(a)));
}

// ---------- Fond de carte : pour ne pas avoir une carte vide sans internet ----------
// « fond-monde » : la version légère gardée d'office ; « fond-vu » : ce que vous avez regardé
const RELIEF = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const fond = u => (u.origin === OFM && /^\/(planet\/.+\.pbf|natural_earth\/.+\.png)$/.test(u.pathname)) || u.href.startsWith(RELIEF);
// L'adresse des tuiles change à chaque mise à jour du fond : on les range sans ce numéro
const cleFond = a => a.replace(/(\/planet\/)[^/]+\/(?=\d+\/\d+\/\d+\.pbf)/, '$1');
async function servirFond(e) {
  const a = e.request.url, cle = cleFond(a);
  try {
    const r = await fetch(a, { mode: 'cors', credentials: 'omit' });
    if (r.ok) e.waitUntil((async copie => {
      if (await (await caches.open('fond-monde')).match(cle)) return;
      const c = await caches.open('fond-vu');
      await c.put(cle, copie);
      if (++vus % 100 === 0) { const k = await c.keys(); for (let i = 0; i < k.length - 1200; i++) await c.delete(k[i]); }
    })(r.clone()).catch(() => {}));
    return r;
  } catch (err) {
    const c = await caches.match(cle);
    if (c) return c;
    throw err;
  }
}
let vus = 0, enCours = null;
async function preparerFond() {
  const c = await caches.open('fond-monde');
  const tj = await (await demander(`${OFM}/planet`)).json(), modele = tj.tiles[0];
  const X = (l, n) => Math.min(n - 1, Math.floor((l + 180) / 360 * n));
  const Y = (a, n) => Math.floor((1 - Math.asinh(Math.tan(a * Math.PI / 180)) / Math.PI) / 2 * n);
  const liste = [];
  // Le monde en vue large, puis l'Europe et la Méditerranée en vue moyenne
  for (let z = 0; z <= 5; z++) {
    const n = 2 ** z, [o, est, sud, nord] = z <= 2 ? [-180, 179.9, -85, 85] : [-20, 37, 28, 55];
    for (let x = X(o, n); x <= X(est, n); x++) for (let y = Y(nord, n); y <= Y(sud, n); y++)
      liste.push(modele.replace('{z}', z).replace('{x}', x).replace('{y}', y), `${RELIEF}/${z}/${x}/${y}.png`);
  }
  let i = 0;
  const un = async () => {
    while (i < liste.length) {
      const a = liste[i++], cle = cleFond(a);
      try { if (!(await c.match(cle))) { const r = await demander(a); if (r.ok) await c.put(cle, r); } } catch (err) { /* au prochain démarrage */ }
    }
  };
  await Promise.all([un(), un(), un(), un()]);
}
self.addEventListener('message', e => {
  if (e.data === 'fond') e.waitUntil(enCours || (enCours = preparerFond().catch(() => {}).finally(() => { enCours = null; })));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const adresse = new URL(e.request.url);
  if (fond(adresse)) { e.respondWith(servirFond(e)); return; }
  if (appli(adresse)) { e.respondWith(servir(e, adresse)); return; }
  if (!ON || !HOTES.includes(adresse.hostname)) return;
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
  // « En ligne » : internet ; sans réseau du tout, les cartes gardées plutôt que rien
  if (REGLAGE.get('cartes') === '0') { e.respondWith(reseau.then(r => r.clone()).catch(async err => { const c = await (await caches.open(CACHE)).match(e.request); if (c) return c; throw err; })); return; }
  e.respondWith((async () => {
    const enCache = () => caches.open(CACHE).then(c => c.match(e.request));
    // Réseau faible : au bout de 6 s, la carte en cache s'il y en a une
    const lent = new Promise(ok => setTimeout(ok, 6000)).then(async () => (await enCache()) || reseau);
    try { return await Promise.race([reseau.then(r => r.clone()), lent]); }
    catch (err) { const c = await enCache(); if (c) return c; throw err; }
  })());
});
