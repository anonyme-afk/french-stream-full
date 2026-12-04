'use strict';

// ═════════════════════════════════════════════════════════════════════════════
// French Stream Full Proxy — manifeste centralisé, catalogue fusionné
// ═════════════════════════════════════════════════════════════════════════════

const { addonBuilder, getRouter } = require('stremio-addon-sdk');
const landingTemplate = require('stremio-addon-sdk/src/landingTemplate');
const path = require('path');
const express = require('express');
const { buildStreams, resolveDirectStream, parseContentVideoId } = require('./src/streams');
const { MovieSeriesAdapter } = require('./src/adapters/movies');
const { AnimeAdapter } = require('./src/adapters/anime');
const store = require('./src/store');
const { indexResult, pagesForContent } = require('./src/indexer');
const { loadSites } = require('./src/config');
const { fetchText } = require('./src/http');
const { catalogScore, isMatch } = require('./src/utils/normalize');
const { discoverMovieSeriesBase, getDiscoveryStatus } = require('./src/site-discovery');
const log = require('./src/logger');
const { createManifest } = require('./src/manifest');
const { explicitSeasonNumberFromTitle } = require('./src/utils/episodes');
const { uniqueContentPages } = require('./src/stream-builder');
// ══════════════════════════════════════════════════════════════════════════════
// CACHE EN MÉMOIRE VIVE (optimisation Render)
// ══════════════════════════════════════════════════════════════════════════════

const RESOLUTION_CACHE_TTL_MS = 10 * 60 * 1000;
const RESOLUTION_CACHE_MAX = 500;
const resolutionCache = new Map();

function getCachedResolution(id) {
  const entry = resolutionCache.get(id);
  if (entry && Date.now() - entry.ts < RESOLUTION_CACHE_TTL_MS) return entry.data;
  resolutionCache.delete(id);
  return null;
}

function setCachedResolution(id, data) {
  if (!resolutionCache.has(id) && resolutionCache.size >= RESOLUTION_CACHE_MAX) {
    resolutionCache.delete(resolutionCache.keys().next().value);
  }
  resolutionCache.set(id, { data, ts: Date.now() });
}

// ══════════════════════════════════════════════════════════════════════════════
// ADAPTERS & SITES
// ══════════════════════════════════════════════════════════════════════════════

const SITES = loadSites();
const adapters = {};
if (SITES.animeSite && SITES.animeSite.enabled) adapters.anime = new AnimeAdapter('anime', SITES.animeSite);
if (SITES.movieSeriesSite && SITES.movieSeriesSite.enabled) adapters.movies = new MovieSeriesAdapter('movies', SITES.movieSeriesSite);
// Précharge le domaine dynamique pendant le démarrage du service Render.
discoverMovieSeriesBase(SITES, adapters).catch(() => {});

// ══════════════════════════════════════════════════════════════════════════════
// CACHE IMDB ID → nom (évite les re-requêtes Cinemeta)
// ══════════════════════════════════════════════════════════════════════════════

const imdbNameCache = new Map();
const IMDB_CACHE_TTL = 3600_000; // 1 heure

async function getImdbName(imdbId, type) {
  const key = `${imdbId}:${type}`;
  const cached = imdbNameCache.get(key);
  if (cached && Date.now() - cached.ts < IMDB_CACHE_TTL) return cached;
  try {
    const res = await fetchText(`https://v3-cinemeta.strem.io/meta/${type}/${imdbId}.json`, { timeout: 5000, retries: 0 });
    if (res.ok) {
      const d = JSON.parse(res.text);
      if (d && d.meta) {
        const entry = { name: d.meta.name, meta: d.meta, ts: Date.now() };
        if (imdbNameCache.size >= 1000 && !imdbNameCache.has(key)) {
          imdbNameCache.delete(imdbNameCache.keys().next().value);
        }
        imdbNameCache.set(key, entry);
        return entry;
      }
    }
  } catch {}
  return null;
}
// ══════════════════════════════════════════════════════════════════════════════
// HELPERS (recopiés de addon.js)
// ══════════════════════════════════════════════════════════════════════════════

function toMeta(row) {
  return {
    id: row.id,
    type: row.type,
    name: row.title,
    poster: row.poster || undefined,
    posterShape: 'poster',
    background: row.background || undefined,
    description: row.synopsis || undefined,
    releaseInfo: row.year ? String(row.year) : undefined,
    genres: row.genres && row.genres.length ? row.genres : undefined
  };
}

async function searchAll(query, type) {
  // Attend la découverte serveur avant d'appeler le domaine films/séries.
  // La découverte est gardée en mémoire et ne dépend pas du disque Render.
  const discoveryPromise = discoverMovieSeriesBase(SITES, adapters);
  const found = new Map();
  const adapterEntries = Object.entries(adapters);
  const promises = adapterEntries.map(async ([key, ad]) => {
    try {
      if (key === 'movies') {
        const status = await discoveryPromise;
        if (!status.ok || !ad.baseUrl) throw new Error(status.error || 'Domaine films/séries introuvable');
      }
      const live = await ad.search(query);
      const candidates = live.map(item => ({
        item,
        score: catalogScore(query, item.title, type, { candYear: item.year })
      })).filter(({ item }) => isMatch(query, item.title, { candYear: item.year }))
        .sort((a, b) => b.score - a.score).slice(0, 8);
      const results = await Promise.all(candidates.map(async ({ item, score }) => {
        let actualType = item.type || 'series';
        if (key === 'movies' && typeof ad.detectContentType === 'function') {
          actualType = await ad.detectContentType(item.url);
          if (!actualType) return null;
        } else if (/\bfilm\b/i.test(item.title || '')) {
          actualType = 'movie';
        }
        if (actualType !== type) return null;
        const id = indexResult(key, { ...item, type: actualType }, type);
        const row = store.getContent(id);
        return { id, row, score };
      })).then(items => items.filter(Boolean));
      return { ok: true, results };
    } catch (e) {
      log.error(key, 'search', String(e).slice(0, 300), { query });
      return { ok: false, error: String(e).slice(0, 300) };
    }
  });
  // Limite l'attente réseau et distingue une panne d'une recherche sans résultat.
  const allResults = await Promise.race([
    Promise.allSettled(promises),
    new Promise(resolve => setTimeout(() => resolve(null), 15000))
  ]);
  if (!allResults) throw new Error('Délai dépassé : aucun site source n’a confirmé la recherche.');
  let successfulSources = 0;
  let failedSources = 0;
  for (const r of allResults) {
    if (r.status === 'fulfilled') {
      if (r.value.ok) successfulSources++;
      else failedSources++;
      for (const item of r.value.results || []) {
        if (!found.has(item.id)) found.set(item.id, { row: item.row, score: item.score });
      }
    } else failedSources++;
  }
  if (!successfulSources || (failedSources && !found.size)) throw new Error('Les sites sources n’ont pas tous répondu ; impossible de confirmer une recherche sans résultat.');
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, 30);
}

let seedingStarted = false;
async function seedCatalog() {
  if (seedingStarted) return;
  seedingStarted = true;
  const popular = [
    { q: 'Gladiator', t: 'movie' }, { q: 'Dune', t: 'movie' }, { q: 'Inception', t: 'movie' },
    { q: 'Avengers', t: 'movie' }, { q: 'Oppenheimer', t: 'movie' }, { q: 'Interstellar', t: 'movie' },
    { q: 'Naruto', t: 'series' }, { q: 'One Piece', t: 'series' }, { q: 'Breaking Bad', t: 'series' },
    { q: 'Game of Thrones', t: 'series' }, { q: 'Stranger Things', t: 'series' }, { q: 'Attack on Titan', t: 'series' }
  ];
  for (const { q, t } of popular) {
    try { await searchAll(q, t); } catch {}
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// MANIFESTE OFFICIEL (fusion)
// ══════════════════════════════════════════════════════════════════════════════

const manifest = createManifest(process.env.BASE_URL || 'https://french-stream-full.onrender.com');
const builder = new addonBuilder(manifest);
// ══════════════════════════════════════════════════════════════════════════════
// CATALOG HANDLER (recopié à l'identique de addon.js)
// ══════════════════════════════════════════════════════════════════════════════

builder.defineCatalogHandler(async (args) => {
  const q = (args.extra && args.extra.search) || '';
  if (!q.trim()) return { metas: [] };
  const res = await searchAll(q, args.type);
  return { metas: res.map((r) => toMeta(r.row)) };
});

// ══════════════════════════════════════════════════════════════════════════════
// META HANDLER (recopié à l'identique de addon.js, enrichi Cinemeta)
// ══════════════════════════════════════════════════════════════════════════════

builder.defineMetaHandler(async (args) => {
  await discoverMovieSeriesBase(SITES, adapters);
  // Cas Cinemeta (tt...)
  if (String(args.id).startsWith('tt')) {
    const entry = await getImdbName(args.id, args.type);
    if (entry && entry.meta) return { meta: entry.meta };
    return { meta: null };
  }

  const row = store.getContent(args.id);
  if (!row) return { meta: null };
  const meta = toMeta(row);
  const pages = pagesForContent(args.id);
  // Extraire toutes les fiches distinctes : chaque saison/spécial peut avoir
  // sa propre URL, tout en étant regroupée sous le même contenu Stremio.
  for (const page of uniqueContentPages(pages)) {
    const ad = adapters[page.site];
    if (!ad) continue;
    try {
      const detail = await ad.extractContent(page.url.split('#')[0]);
      if (!detail) continue;
      if (detail.type === 'series' && meta.type !== 'series') {
        row.type = 'series'; meta.type = 'series';
      }
      const seasonFallback = page.season ?? explicitSeasonNumberFromTitle(detail.title);
      if (detail.episodes && detail.episodes.length) {
        store.upsertPages(detail.episodes.map(ep => {
          const season = ep.season ?? seasonFallback ?? 1;
          return {
            url: `${page.url.split('#')[0]}#s=${season}&ep=${ep.episode}&v=${(ep.version || 'vf').toLowerCase()}`,
            site: page.site, contentId: args.id, season, episode: ep.episode,
            episodeTitle: ep.title, status: 200
          };
        }));
      }
      store.upsertContent({ ...row, title: row.title, type: meta.type,
        poster: row.poster || detail.poster, background: row.background || detail.background,
        synopsis: row.synopsis || detail.synopsis, genres: row.genres?.length ? row.genres : detail.genres });
    } catch (err) {
      log.error(page.site, 'meta-extract', String(err).slice(0, 300));
    }
  }
  const eps = store.episodesFor(args.id);
  const refreshed = store.getContent(args.id);
  if (refreshed) Object.assign(meta, toMeta(refreshed));

  if (eps && eps.length) {
    const seen = new Set();
    meta.videos = [];
    for (const e of eps) {
      const key = `${e.season}x${e.episode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      meta.videos.push({
        id: `${args.id}:${e.season}:${e.episode}`,
        title: e.title || `Episode ${e.episode}`,
        season: e.season,
        episode: e.episode
      });
    }
  }
  return { meta };
});
// ══════════════════════════════════════════════════════════════════════════════
// STREAM HANDLER (logique dynamique corrigée avec proxy réseau)
// ══════════════════════════════════════════════════════════════════════════════

function streamResult(streams) {
  return {
    streams,
    behaviorHints: { notWebReady: false }
  };
}

builder.defineStreamHandler(async (args) => {
  await discoverMovieSeriesBase(SITES, adapters);
  const cached = getCachedResolution(args.id);
  if (cached) return cached;

  // Cas A : ID Cinemeta (tt0172495 ou tt0903747:1:2)
  if (String(args.id).startsWith('tt')) {
    try {
      const parts = String(args.id).split(':');
      const imdbId = parts[0];
      const season = parts[1] ? parseInt(parts[1], 10) : 1;
      const episode = parts[2] ? parseInt(parts[2], 10) : null;
      const entry = await getImdbName(imdbId, args.type);
      if (entry && entry.name) {
        const searchRes = await searchAll(entry.name, args.type);
        if (searchRes.length) {
          for (const sr of searchRes.slice(0, 3)) {
            const pages = pagesForContent(sr.row.id);
            if (pages.length) {
              const streams = await buildStreams(pages, { season, episode, version: null }, { adapters, SITES });
              if (streams.length) {
                setCachedResolution(args.id, streamResult(streams));
                return streamResult(streams);
              }
            }
          }
        }
      }
    } catch (e) {
      log.error('cinemeta', 'stream', String(e).slice(0, 300), { id: args.id });
    }
    setCachedResolution(args.id, streamResult([]));
    return streamResult([]);
  }
  // Cas B : ID natif FSF (fsf:anime:hash ou fsf:anime:hash:S1E2)
  const video = parseContentVideoId(args.id);
  if (!video) return streamResult([]);
  const { contentId, season, episode } = video;
  const pages = pagesForContent(contentId);
  if (!pages.length) return streamResult([]);
  const streams = await buildStreams(pages, { season, episode, version: null }, { adapters, SITES });
  setCachedResolution(args.id, streamResult(streams));
  return streamResult(streams);
});

// ══════════════════════════════════════════════════════════════════════════════
// DÉMARRAGE DU SERVEUR (SDK Stremio)
// ══════════════════════════════════════════════════════════════════════════════

const addonInterface = builder.getInterface();
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const publicDir = path.join(__dirname, 'public');

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  next();
});
app.use(express.static(publicDir, { maxAge: '1d' }));

app.get('/health', async (req, res) => {
  const discovery = await discoverMovieSeriesBase(SITES, adapters);
  res.json({
    status: 'ok',
    version: manifest.version,
    gitCommit: process.env.RENDER_GIT_COMMIT || null,
    gitBranch: process.env.RENDER_GIT_BRANCH || null,
    adapters: Object.keys(adapters),
    movieSeriesDomain: { ...getDiscoveryStatus(), ok: discovery.ok }
  });
});

app.use(getRouter(addonInterface));

const landingHTML = landingTemplate(addonInterface.manifest);
app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(landingHTML);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n════════════════════════════════════════════════════════════════════════════════`);
  console.log(`  ${manifest.name} v${manifest.version}`);
  console.log(`  Manifest : http://127.0.0.1:${PORT}/manifest.json`);
  console.log(`  Port     : ${PORT}`);
  console.log(`════════════════════════════════════════════════════════════════════════════════\n`);
});
