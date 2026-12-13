#!/usr/bin/env node
'use strict';

// Campagne de tests large sur l'add-on : titres connus, niche, régionaux,
// anime, séries, requêtes inconnues et fautes de frappe volontaires.
// Chaque cas passe par les vraies routes Stremio (catalogue → fiche → flux),
// exactement comme le fait le client, puis le rapport agrège les résultats
// pour montrer où l'add-on est solide et où il ne trouve rien.
//
//   node src/tools/campaign.js                    # campagne standard
//   node src/tools/campaign.js --streams          # + résolution des flux
//   node src/tools/campaign.js --only="Dune,Bleach"  # cas ciblés
//   node src/tools/campaign.js --render           # interroge aussi l'instance déployée
//
// Aucun jeton ni URL complète n'est écrit dans le rapport.

const { loadSites } = require('../config');
const { AnimeAdapter } = require('../adapters/anime');
const { MovieSeriesAdapter } = require('../adapters/movies');
const { registerHandlers } = require('../addon-core');
const { discoverMovieSeriesBase } = require('../site-discovery');
const { score, isMatch } = require('../utils/normalize');

const args = process.argv.slice(2);

// Sources effectivement refusées (429) pendant la campagne : renseigné par
// createLocalInterface pour que le rapport sépare « titre absent » de
// « site bloqué », deux causes très différentes derrière une liste vide.
const sourceStatus = new Map();
const unavailableSources = () => [...sourceStatus.entries()].filter(([, v]) => v.blocked).map(([k]) => k);
let searchCalls = 0;
const hasFlag = (name) => args.includes(`--${name}`);
const valueOf = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3).trim();

const WITH_STREAMS = hasFlag('streams');
const WITH_RENDER = hasFlag('render');
const ONLY = valueOf('only') ? valueOf('only').split(',').map((s) => s.trim()).filter(Boolean) : null;
const FAMILY = valueOf('family'); // film | série | anime
// Les sites sources limitent le débit : sans pause, la campagne se bloque
// elle-même en 429 et les cas suivants ne sont plus réellement testés.
const DELAY_MS = Number(valueOf('delay')) || 700;

// ─── Cas de test ───────────────────────────────────────────────────────────
// `expect` est un indice de difficulté, pas une exigence : il sert à classer
// les lignes du rapport (trouvé d'emblée / trouvé après recherche / introuvable).
const MOVIES = [
  // Grands classiques connus
  { q: 'Dune', group: 'connu' },
  { q: 'Inception', group: 'connu' },
  { q: 'Interstellar', group: 'connu' },
  { q: 'Titanic', group: 'connu' },
  { q: 'Gladiator', group: 'connu' },
  { q: 'Oppenheimer', group: 'connu' },
  { q: 'The Matrix', group: 'connu' },
  { q: 'Avengers', group: 'connu' },
  { q: 'Jurassic Park', group: 'connu' },
  { q: 'Spider-Man', group: 'connu' },
  // Français / européens
  { q: 'Intouchables', group: 'français' },
  { q: 'Amélie Poulain', group: 'français' },
  { q: 'Taxi', group: 'français' },
  { q: 'Les Choristes', group: 'français' },
  { q: 'Le Fabuleux Destin', group: 'français' },
  // Niche / culte / horreur / asiatique
  { q: 'Tetsuo', group: 'niche' },
  { q: 'Eraserhead', group: 'niche' },
  { q: 'Hereditary', group: 'niche' },
  { q: 'Parasite', group: 'niche' },
  { q: 'Oldboy', group: 'niche' },
  { q: 'The Lighthouse', group: 'niche' },
  { q: 'Climax', group: 'niche' },
  { q: 'Blue Valentine', group: 'niche' },
  // Très récents / populaires
  { q: 'Barbie', group: 'récent' },
  { q: 'Everything Everywhere', group: 'récent' },
  { q: 'Wicked', group: 'récent' },
  // Introuvables par nature
  { q: 'Zzzqxv Film Inexistant', group: 'inconnu' },
  { q: 'Blorkendorff 2099', group: 'inconnu' },
  // Fautes de frappe
  { q: 'Incepton', group: 'faute' },
  { q: 'Interstelar', group: 'faute' },
  { q: 'Oppenhemier', group: 'faute' }
];

const SERIES = [
  { q: 'Breaking Bad', group: 'connu' },
  { q: 'Game of Thrones', group: 'connu' },
  { q: 'Stranger Things', group: 'connu' },
  { q: 'The Walking Dead', group: 'connu' },
  { q: 'The Boys', group: 'connu' },
  { q: 'Sherlock', group: 'connu' },
  { q: 'Prison Break', group: 'connu' },
  { q: 'The Last of Us', group: 'connu' },
  { q: 'The Office', group: 'connu' },
  { q: 'Peaky Blinders', group: 'connu' },
  { q: 'Dark', group: 'niche' },
  { q: 'Severance', group: 'niche' },
  { q: 'Fleabag', group: 'niche' },
  { q: 'Le Bureau des Légendes', group: 'français' },
  { q: 'Dix pour cent', group: 'français' },
  { q: 'Plus belle la vie', group: 'français' },
  { q: 'Kaamelott', group: 'français' },
  { q: 'Zzzqxv Série Inexistante', group: 'inconnu' },
  { q: 'Brakking Bad', group: 'faute' }
];

const ANIME = [
  { q: 'Naruto', group: 'connu' },
  { q: 'One Piece', group: 'connu' },
  { q: 'L’Attaque des Titans', group: 'connu' },
  { q: 'Demon Slayer', group: 'connu' },
  { q: 'Jujutsu Kaisen', group: 'connu' },
  { q: 'Death Note', group: 'connu' },
  { q: 'Dragon Ball Z', group: 'connu' },
  { q: 'My Hero Academia', group: 'connu' },
  { q: 'One Punch Man', group: 'connu' },
  { q: 'Tokyo Ghoul', group: 'connu' },
  { q: 'Bleach', group: 'connu' },
  { q: 'Hunter x Hunter', group: 'connu' },
  { q: 'Vinland Saga', group: 'niche' },
  { q: 'Mushishi', group: 'niche' },
  { q: 'Monster', group: 'niche' },
  { q: 'Zzzqxv Anime Inexistant', group: 'inconnu' },
  { q: 'Narutto', group: 'faute' }
];

// Trois familles distinctes au rapport : un film, une série et un anime ne
// suivent pas le même chemin dans l'add-on (catalogues et adaptateur différents).
const CASES = [
  ...MOVIES.map((c) => ({ ...c, type: 'movie', catalog: 'fsf-movies', kind: 'film' })),
  ...SERIES.map((c) => ({ ...c, type: 'series', catalog: 'fsf-series', kind: 'série' })),
  ...ANIME.map((c) => ({ ...c, type: 'series', catalog: 'fsf-series', kind: 'anime', group: `anime/${c.group}` }))
].filter((c) => !ONLY || ONLY.some((o) => c.q.toLowerCase().includes(o.toLowerCase())))
  .filter((c) => !FAMILY || c.kind === FAMILY);

// ─── Adaptateur local : les handlers Stremio appelés directement ──────────
// Évite un serveur HTTP tout en passant par le même code que Stremio utilise.
function createLocalInterface() {
  const SITES = loadSites();
  const adapters = {};
  if (SITES.animeSite && SITES.animeSite.enabled) adapters.anime = new AnimeAdapter('anime', SITES.animeSite);
  if (SITES.movieSeriesSite && SITES.movieSeriesSite.enabled) adapters.movies = new MovieSeriesAdapter('movies', SITES.movieSeriesSite);

  // Les adaptateurs sont enveloppés pour noter, source par source, si elle a
  // refusé la requête : c'est la seule information qui distingue un 429 d'une
  // recherche réellement vide.
  for (const [key, ad] of Object.entries(adapters)) {
    sourceStatus.set(key, { blocked: false, lastError: null });
    const realSearch = ad.search.bind(ad);
    ad.search = async (query) => {
      searchCalls++;
      try {
        const results = await realSearch(query);
        sourceStatus.get(key).blocked = false;
        return results;
      } catch (e) {
        const message = String(e.message || e);
        if (/429|Limite de requ|trop de requ|too many request/i.test(message)) {
          sourceStatus.set(key, { blocked: true, lastError: message });
        }
        throw e;
      }
    };
  }

  const handlers = {};
  registerHandlers({
    defineCatalogHandler: (fn) => { handlers.catalog = fn; },
    defineMetaHandler: (fn) => { handlers.meta = fn; },
    defineStreamHandler: (fn) => { handlers.stream = fn; }
  }, { SITES, adapters });

  return { SITES, adapters, handlers };
}

// ─── Adaptateur distant : l'instance Render, par HTTP ────────────────────
function createRenderInterface(base) {
  const get = async (path) => {
    const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(120000) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return {
    handlers: {
      catalog: async (args) => {
        const extra = args.extra && args.extra.search ? `/search=${encodeURIComponent(args.extra.search)}` : '';
        const r = await get(`/catalog/${args.type}/${args.catalogId}${extra}.json`);
        return { metas: r.body?.metas || [] };
      },
      meta: async (args) => {
        const r = await get(`/meta/${args.type}/${encodeURIComponent(args.id)}.json`);
        return { meta: r.body?.meta || null };
      },
      stream: async (args) => {
        const r = await get(`/stream/${args.type}/${encodeURIComponent(args.id)}.json`);
        return { streams: r.body?.streams || [] };
      }
    }
  };
}

// ─── Un cas complet : recherche → fiche → flux ────────────────────────────
async function runCaseOnce(target, c) {
  const row = { query: c.q, type: c.type, group: c.group, kind: c.kind, catalogOk: false, count: 0, top: null, titleScore: 0, match: false, metaOk: false, episodes: 0, streams: null, natives: 0, externals: 0, ms: 0, error: null };
  const t0 = Date.now();
  for (const v of sourceStatus.values()) { v.blocked = false; }
  searchCalls = 0;
  try {
    const catalog = await target.handlers.catalog({ type: c.type, id: c.catalog, extra: { search: c.q } });
    const metas = catalog.metas || [];
    row.count = metas.length;
    row.catalogOk = metas.length > 0;
    // Le handler renvoie une liste vide aussi bien pour « aucun titre » que
    // pour « source bloquée » : le détail des sources est lu juste après.
    row.unavailable = unavailableSources().length > 0;
    if (!metas.length) {
      // Aucune source interrogée du tout : le disjoncteur a mis les sites de
      // côté après un 429. Ce cas n'a pas été testé, il ne faut pas le
      // compter comme « titre introuvable ».
      if (!searchCalls) { row.skipped = true; row.unavailable = true; }
      return row;
    }
    const top = metas[0];
    row.top = top.name;
    row.titleScore = score(c.q, top.name || '');
    row.match = isMatch(c.q, top.name || '');

    const meta = await target.handlers.meta({ type: c.type, id: top.id });
    row.metaOk = !!meta.meta;
    row.episodes = meta.meta?.videos?.length || 0;

    if (WITH_STREAMS && meta.meta) {
      const videoId = row.episodes ? meta.meta.videos[0].id : top.id;
      const result = await target.handlers.stream({ type: c.type, id: videoId });
      const streams = result.streams || [];
      row.streams = streams.length;
      for (const s of streams) (s.url ? row.natives++ : row.externals++);
    }
  } catch (e) {
    const message = String(e.message || e);
    row.error = `${e.name || 'erreur'} : ${message.slice(0, 120)}`;
    // Un 429 n'est pas « le titre n'existe pas » : la source a refusé la
    // requête. Les compter ensemble ferait croire que les titres manquent.
    row.blocked = /429|Limite de requ|trop de requ|too many request/i.test(message);
    row.unavailable = row.blocked || /Délai dépassé|aborted|ETIMEDOUT|ENOTFOUND|ECONNRESET|socket hang up|introuvable/i.test(message);
  } finally {
    row.ms = Date.now() - t0;
  }
  return row;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Un cas peut échouer pour une raison qui n'a rien à voir avec le titre :
// disjoncteur déjà ouvert sur la source après un 429, ou réponse tardive.
// Conclure « introuvable » à ce moment-là donnerait un rapport faux, donc le
// cas est retenté après une pause, en notant s'il a fallu attendre.
async function runCase(target, c, { attempts = 2, retryDelayMs = 45000 } = {}) {
  let row = await runCaseOnce(target, c);
  for (let i = 1; i < attempts && row.unavailable && !row.catalogOk; i++) {
    if (process.stdout.isTTY) process.stdout.write(`  pause ${Math.round(retryDelayMs / 1000)} s (source limitée)…            `);
    await sleep(retryDelayMs);
    const again = await runCaseOnce(target, c);
    again.retried = (again.retried || 0) + i;
    row = again;
  }
  if (!row.unavailable && !row.catalogOk) row.confirmedMissing = true;
  return row;
}

// ─── Rapport ─────────────────────────────────────────────────────────────
function bar(found, total, width = 18) {
  const filled = total ? Math.round((found / total) * width) : 0;
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)} ${String(found).padStart(3)}/${String(total).padEnd(3)}`;
}

function summarize(label, rows) {
  // Les cas dont la source a refusé la requête (429, réseau) ne mesurent pas
  // l'add-on : ils sortent du dénominateur et sont signalés à part.
  const unavailable = rows.filter((r) => r.unavailable && !r.catalogOk);
  const rows0 = rows;
  rows = rows.filter((r) => !unavailable.includes(r));
  const total = rows.length;
  const found = rows.filter((r) => r.catalogOk).length;
  const matched = rows.filter((r) => r.match).length;
  const errored = rows.filter((r) => r.error).length;
  const avgMs = total ? Math.round(rows.reduce((a, r) => a + r.ms, 0) / total) : 0;
  const withStreams = rows.filter((r) => r.streams != null);
  const natives = withStreams.reduce((a, r) => a + r.natives, 0);
  const externals = withStreams.reduce((a, r) => a + r.externals, 0);
  console.log(`\n${label}`);
  console.log(`  trouvés      ${bar(found, total)}`);
  console.log(`  pertinents   ${bar(matched, total)}   (le 1er résultat correspond au titre cherché)`);
  if (errored) console.log(`  erreurs      ${errored}`);
  console.log(`  temps moyen  ${avgMs} ms`);
  if (withStreams.length) {
    console.log(`  flux         ${withStreams.length} cas résolus → ${natives} natif(s), ${externals} externe(s)`);
  }
  if (unavailable.length) {
    const blocked = unavailable.filter((r) => r.blocked).length;
    console.log(`  indisponibles ${unavailable.length} cas ignorés (${blocked} refusés par la source (429), ${unavailable.length - blocked} réseau)`);
  }
  return { total, found, matched, errored, avgMs, unavailable: unavailable.length, rows: rows0 };
}

function detail(rows, predicate, title) {
  const list = rows.filter(predicate);
  if (!list.length) return;
  console.log(`\n  ${title} :`);
  for (const r of list) {
    const bits = [`${r.count} résultat(s)`];
    if (r.top) bits.push(`1er « ${r.top} » (score ${r.titleScore.toFixed(2)})`);
    if (r.episodes) bits.push(`${r.episodes} ép.`);
    if (r.streams != null) bits.push(`${r.streams} flux : ${r.natives} natif(s)/${r.externals} externe(s)`);
    if (r.error) bits.push(`ERREUR ${r.error}`);
    console.log(`    [${r.group}] « ${r.query} » → ${bits.join(', ')} (${r.ms} ms)`);
  }
}

(async () => {
  console.log('═'.repeat(78));
  console.log('  CAMPAGNE DE TESTS French-Stream-Full');
  console.log(`  ${CASES.length} cas${WITH_STREAMS ? ' · résolution des flux' : ''}${WITH_RENDER ? ' · local + déployé' : ' · local'}`);
  console.log('═'.repeat(78));

  const local = createLocalInterface();
  await discoverMovieSeriesBase(local.SITES, local.adapters);
  console.log(`  Domaine films/séries : ${local.SITES.movieSeriesSite.baseUrl || '(découverte en cours)'}`);

  console.log(`\n▶ Interrogation locale (${CASES.length} cas)…`);
  const localRows = [];
  for (const [i, c] of CASES.entries()) {
    const r = await runCase(local, c);
    localRows.push(r);
    process.stdout.write(`\r  ${i + 1}/${CASES.length}  ${String(c.q).slice(0, 34).padEnd(34)}`);
  }
  process.stdout.write('\n');
  const localStats = summarize('── LOCAL ──', localRows);

  for (const kind of ['film', 'série', 'anime']) {
    const rows = localRows.filter((r) => r.kind === kind);
    if (rows.length) summarize(`── LOCAL · ${kind.toUpperCase()}S ──`, rows);
  }

  const groups = [...new Set(localRows.map((r) => r.group))];
  console.log('\n  Par famille :');
  for (const g of groups) {
    const rows = localRows.filter((r) => r.group === g);
    console.log(`    ${g.padEnd(16)} ${bar(rows.filter((r) => r.catalogOk).length, rows.length, 12)}`);
  }

  detail(localRows, (r) => r.catalogOk && !r.match, 'Trouvés mais premier résultat hors sujet');
  detail(localRows, (r) => !r.catalogOk && !r.unavailable, 'Introuvables (la source a répondu, aucun titre)');
  detail(localRows, (r) => !r.catalogOk && r.unavailable, 'Non testables (source bloquée ou réseau)');
  detail(localRows, (r) => r.error, 'Erreurs');
  if (WITH_STREAMS) {
    detail(localRows, (r) => r.streams === 0, 'Trouvés mais aucun flux');
    detail(localRows, (r) => r.streams > 0 && r.natives === 0, 'Flux uniquement en lecteur externe');
  }

  if (WITH_RENDER) {
    const base = 'https://french-stream-full.onrender.com';
    console.log(`\n▶ Interrogation de l’instance déployée (${base})…`);
    const remote = createRenderInterface(base);
    const remoteRows = [];
    for (const [i, c] of CASES.entries()) {
      const r = await runCase(remote, c);
      remoteRows.push(r);
      process.stdout.write(`\r  ${i + 1}/${CASES.length}  ${String(c.q).slice(0, 34).padEnd(34)}`);
    }
    process.stdout.write('\n');
    summarize('── DÉPLOYÉ ──', remoteRows);
    const missing = remoteRows.filter((r, i) => !r.catalogOk && localRows[i].catalogOk);
    if (missing.length) {
      console.log('\n  Présents en local, absents sur l’instance déployée (retarde un déploiement ?) :');
      for (const r of missing) console.log(`    [${r.group}] « ${r.query} »`);
    }
    const broken = remoteRows.filter((r) => r.error);
    if (broken.length) {
      console.log('\n  Erreurs sur l’instance déployée :');
      for (const r of broken) console.log(`    [${r.group}] « ${r.query} » → ${r.error}`);
    }
  }

  console.log(`\n${'═'.repeat(78)}`);
  console.log(`  Bilan local : ${localStats.found}/${localStats.total} requêtes avec résultats, ${localStats.matched} pertinents, ${localStats.avgMs} ms en moyenne.`);
  console.log('═'.repeat(78));
})().catch((e) => {
  console.error('Campagne interrompue :', e);
  process.exitCode = 1;
});
