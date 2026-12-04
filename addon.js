#!/usr/bin/env node
'use strict';
// ═══════════════════════════════════════════════════════════════
// French-Stream-Full v2.4.10 — add-on Stremio
// ═══════════════════════════════════════════════════════════════
// • Recherche parallèle (adapters simultanés)
// • Cache Cinemeta IMDB → titre (évite les re-requêtes)
// • Metadata enrichie (poster, description, genres, année)
// • Flux directs quand disponibles, lien externe conservé en solution de repli
// • Filtrage des faux flux et délais adaptés à Stremio
// • Timeout Stremio-friendly (< 15s max par requête)
// ═══════════════════════════════════════════════════════════════

const path = require('path');
const express = require('express');
const { addonBuilder, getRouter } = require('stremio-addon-sdk');
const landingTemplate = require('stremio-addon-sdk/src/landingTemplate');
const { loadSites } = require('./src/config');
const store = require('./src/store');
const { indexResult, pagesForContent } = require('./src/indexer');
const { AnimeAdapter } = require('./src/adapters/anime');
const { MovieSeriesAdapter } = require('./src/adapters/movies');
const { catalogScore, isMatch } = require('./src/utils/normalize');
const { fetchText } = require('./src/http');
const log = require('./src/logger');
const { buildStreams, resolveDirectStream, parseContentVideoId } = require('./src/streams');
// ═══════════════════════════════════════════════════════════════════════════════
// HEADERS POUR LECTURE NATIVE DANS STREMIO
// ═══════════════════════════════════════════════════════════════════════════════
const PROXY_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  'Referer': 'https://fs26.lol/',
  'Accept': '*/*',
  'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8'
};

function streamResult(streams) {
  return {
    streams,
    behaviorHints: { notWebReady: false }

  };
}

const { discoverMovieSeriesBase, getDiscoveryStatus } = require('./src/site-discovery');

const SITES = loadSites();
const adapters = {};
if (SITES.animeSite && SITES.animeSite.enabled) adapters.anime = new AnimeAdapter('anime', SITES.animeSite);
if (SITES.movieSeriesSite && SITES.movieSeriesSite.enabled) adapters.movies = new MovieSeriesAdapter('movies', SITES.movieSeriesSite);
discoverMovieSeriesBase(SITES, adapters).catch(() => {});

// ─── Cache IMDB ID → nom (évite de re-requêter Cinemeta à chaque stream) ───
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
        imdbNameCache.set(key, entry);
        return entry;
      }
    }
  } catch {}
  return null;
}

const { createManifest } = require('./src/manifest');
const { explicitSeasonNumberFromTitle } = require('./src/utils/episodes');
const { uniqueContentPages } = require('./src/stream-builder');
const manifest = createManifest(process.env.BASE_URL || 'https://french-stream-full.onrender.com');

const builder = new addonBuilder(manifest);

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

// ─── Recherche PARALLELE (tous les adapters en même temps) ───
async function searchAll(query, type) {
  // Attend la découverte serveur avant d'appeler le domaine films/séries.
  // La découverte est gardée en mémoire et ne dépend pas du disque Render.
  const discoveryPromise = discoverMovieSeriesBase(SITES, adapters);
  const found = new Map();

  // Recherche en direct sur les sites sources.
  const adapterEntries = Object.entries(adapters);
  const promises = adapterEntries.map(async ([key, ad]) => {
    try {
      if (key === 'movies') {
        const status = await discoveryPromise;
        if (!status.ok || !ad.baseUrl) throw new Error(status.error || 'Domaine films/séries introuvable');
      }
      const live = await ad.search(query);
      const candidates = live.map((item) => ({
        item,
        score: catalogScore(query, item.title, type, { candYear: item.year })
      })).filter(({ item }) => isMatch(query, item.title, { candYear: item.year }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);
      return (await Promise.all(candidates.map(async ({ item, score }) => {
        // Chaque catalogue interroge toutes les sources, puis classe la fiche.
        let actualType = item.type || 'series';
        if (key === 'movies' && typeof ad.detectContentType === 'function') {
          actualType = await ad.detectContentType(item.url);
          if (!actualType || actualType !== type) return null;
        }
        if (/\bfilm\b/i.test(item.title || '')) actualType = 'movie';
        if (actualType !== type) return null;
        const id = indexResult(key, { ...item, type: actualType }, actualType);
        const row = store.getContent(id);
        return { id, row, score };
      }))).filter(Boolean);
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
      if (Array.isArray(r.value)) successfulSources++;
      else failedSources++;
      for (const item of Array.isArray(r.value) ? r.value : []) {
        if (!found.has(item.id)) found.set(item.id, { row: item.row, score: item.score });
      }
    } else failedSources++;
  }
  if (!successfulSources || (failedSources && !found.size)) throw new Error('Les sites sources n’ont pas tous répondu ; impossible de confirmer une recherche sans résultat.');

  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, 30);
}

// ─── Seeding populaire en arrière-plan ───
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

// ═══════════════════════════════════════════════════════════════
//  CATALOG HANDLER
// ═══════════════════════════════════════════════════════════════
builder.defineCatalogHandler(async (args) => {
  const q = (args.extra && args.extra.search) || '';
  if (!q.trim()) return { metas: [] };
  const res = await searchAll(q, args.type);
  return { metas: res.map((r) => toMeta(r.row)) };
});

// ═══════════════════════════════════════════════════════════════
//  META HANDLER — enrichi avec Cinemeta
// ═══════════════════════════════════════════════════════════════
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

// ═══════════════════════════════════════════════════════════════
//  STREAM HANDLER — ultra rapide, parallèle
// ═══════════════════════════════════════════════════════════════
builder.defineStreamHandler(async (args) => {
  await discoverMovieSeriesBase(SITES, adapters);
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
          // Try multiple results, not just the first
          for (const sr of searchRes.slice(0, 3)) {
            const pages = pagesForContent(sr.row.id);
            if (pages.length) {
              const streams = await buildStreams(pages, { season, episode, version: null }, { adapters, SITES });
              if (streams.length) return streamResult(streams);
            }
          }
        }
      }
    } catch (e) {
      log.error('cinemeta', 'stream', String(e).slice(0, 300), { id: args.id });
    }
    return streamResult([]);
  }

  // Cas B : ID natif FSF (fsf:anime:hash ou fsf:anime:hash:S1E2)
  const video = parseContentVideoId(args.id);
  if (!video) return streamResult([]);
  const { contentId, season, episode } = video;
  const pages = pagesForContent(contentId);
  if (!pages.length) return streamResult([]);
  const streams = await buildStreams(pages, { season, episode, version: null }, { adapters, SITES });
  return streamResult(streams);
});

// ═══════════════════════════════════════════════════════════════
//  EXPRESS SERVER
// ═══════════════════════════════════════════════════════════════
const app = express();
const PORT = process.env.PORT || 7000;

// CORS
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  next();
});

// Static assets
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir, { maxAge: '1d' }));
app.use('/public', express.static(publicDir, { maxAge: '1d' }));

app.get('/logo.png', (req, res) => {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(publicDir, 'logo.png'));
});

app.get('/logo.svg', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(publicDir, 'logo.svg'));
});

// /play endpoint — fallback redirect (pour compatibilité)
app.get('/play', async (req, res) => {
  const source = req.query.source;
  if (!source) return res.status(400).send('Source manquante');
  try {
    const parentReferer = SITES.movieSeriesSite.baseUrl ? `${SITES.movieSeriesSite.baseUrl}/` : undefined;
    const direct = await resolveDirectStream(source, parentReferer);
    if (direct && direct.url) {
      return res.redirect(307, direct.url);
    }
    return res.redirect(307, source);
  } catch (e) {
    return res.redirect(307, source);
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  const contents = store.allContents().length;
  const adaptersActive = Object.keys(adapters);
  res.json({
    status: 'ok',
    version: manifest.version,
    gitCommit: process.env.RENDER_GIT_COMMIT || null,
    gitBranch: process.env.RENDER_GIT_BRANCH || null,
    contents,
    adapters: adaptersActive,
    movieSeriesDomain: getDiscoveryStatus()
  });
});

// Routeur officiel SDK Stremio
const addonInterface = builder.getInterface();
app.use(getRouter(addonInterface));

// Page d'accueil / landing
const landingHTML = landingTemplate(addonInterface.manifest);
app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(landingHTML);
});

app.listen(PORT, () => {
  console.log(`\n══════════════════════════════════════════════`);
  console.log(`  French-Stream-Full v${manifest.version}`);
  console.log(`  Manifest : http://127.0.0.1:${PORT}/manifest.json`);
  console.log(`  Logo     : http://127.0.0.1:${PORT}/logo.png`);
  console.log(`  Health   : http://127.0.0.1:${PORT}/health`);
  console.log(`  Sites    : ${Object.keys(adapters).join(', ') || 'AUCUN'}`);
  console.log(`══════════════════════════════════════════════\n`);
  // Pre-seed catalog en arrière-plan
  setTimeout(() => seedCatalog().catch(() => {}), 2000);
});
