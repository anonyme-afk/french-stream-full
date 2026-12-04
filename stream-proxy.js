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
const { searchVariantsWithFallback, bestSearchMatch, searchHasLanguageSuffix } = require('./src/utils/normalize');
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
      let candidates = [];
      const variants = searchVariantsWithFallback(query);
      for (const variant of variants.slice(0, searchHasLanguageSuffix(query) ? variants.length : 1)) {
        const batch = await ad.search(variant);
        candidates = bestSearchMatch(variant, batch, type).slice(0, 8);
        if (candidates.length) break;
      }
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
        for (const ep of detail.episodes) store.upsertEpisode(args.id, {
          season: ep.season ?? seasonFallback ?? 1, episode: ep.episode,
          title: ep.title, poster: ep.poster || ep.thumbnail, pageUrl: page.url.split('#')[0]
        });
        store.upsertPages(detail.episodes.map(ep => {
          const season = ep.season ?? seasonFallback ?? 1;
          return {
            url: `${page.url.split('#')[0]}#s=${season}&ep=${ep.episode}&v=${(ep.version || 'vf').toLowerCase()}`,
            site: page.site, contentId: args.id, season, episode: ep.episode,
            episodeTitle: ep.title, episodePoster: ep.poster || ep.thumbnail || null, status: 200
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
        thumbnail: e.poster || row.poster || undefined,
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

const HLS_ALLOWED_HOSTS = new Set(['vidzy.org', 'v6.vidzy.org', 'v7.vidzy.org', 'v8.vidzy.org']);
function safeMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && HLS_ALLOWED_HOSTS.has(url.hostname.toLowerCase()) ? url : null;
  } catch { return null; }
}
function playlistSignature(url, referer) {
  const crypto = require('crypto');
  return crypto.createHmac('sha256', process.env.STREAM_PROXY_SECRET || process.env.BASE_URL || 'fsf-ephemeral-key')
    .update(`${url.href}\n${referer}`).digest('hex');
}

function rewriteHlsPlaylist(playlist, playlistUrl, referer) {
  const baseUrl = process.env.BASE_URL || 'https://french-stream-full.onrender.com';
  const toRelay = (value) => {
    let target;
    try { target = safeMediaUrl(new URL(value, playlistUrl).href); } catch { return value; }
    if (!target) return value;
    const sig = playlistSignature(target, referer);
    return new URL(`/stream-hls?src=${encodeURIComponent(target.href)}&referer=${encodeURIComponent(referer)}&sig=${sig}`, baseUrl).href;
  };
  return String(playlist)
    .replace(/^(?!#)([^\s]+)$/gm, (line) => toRelay(line))
    .replace(/\bURI="([^"]+)"/g, (all, uri) => `URI="${toRelay(uri)}"`);
}

function isVidzyReferer(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'vidzy.org' || url.hostname.endsWith('.vidzy.org'));
  } catch { return false; }
}

app.get('/stream-hls', async (req, res) => {
  const referer = String(req.query.referer || '');
  let upstreamUrl = safeMediaUrl(String(req.query.src || ''));
  if (!upstreamUrl || !isVidzyReferer(referer)) return res.sendStatus(400);
  if (!req.query.sig && upstreamUrl.pathname.toLowerCase().endsWith('.m3u8')) {
    let body;
    try { body = await fetch(upstreamUrl, { headers: { Referer: referer, Origin: new URL(referer).origin, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36' }, signal: AbortSignal.timeout(8000) }); }
    catch { return res.sendStatus(502); }
    if (!body.ok) return res.sendStatus(body.status);
    const playlist = await body.text();
    if (!playlist.includes('#EXTM3U')) return res.sendStatus(415);
    const rewritten = rewriteHlsPlaylist(playlist, upstreamUrl, referer);
    res.set({ 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }).send(rewritten);
    return;
  }
  const sig = String(req.query.sig || '');
  const expected = playlistSignature(upstreamUrl, referer);
  const crypto = require('crypto');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return res.sendStatus(403);
  try {
    const requestHeaders = { Referer: referer, Origin: new URL(referer).origin, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36' };
    if (req.headers.range) requestHeaders.Range = req.headers.range;
    const upstream = await fetch(upstreamUrl, { headers: requestHeaders, signal: AbortSignal.timeout(30000) });
    if (!upstream.ok) return res.sendStatus(upstream.status);
    const contentType = upstream.headers.get('content-type') || '';
    res.set('Cache-Control', 'no-store');
    if (/mpegurl/i.test(contentType) || /\.m3u8(?:$|\?)/i.test(upstreamUrl.href)) {
      const body = await upstream.text();
      const output = rewriteHlsPlaylist(body, upstreamUrl, referer);
      res.type('application/vnd.apple.mpegurl').send(output);
      return;
    }
    res.status(upstream.status);
    for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const value = upstream.headers.get(header);
      if (value) res.set(header, value);
    }
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    res.set('Accept-Ranges', 'bytes');
    if (upstream.body) require('stream').Readable.fromWeb(upstream.body).pipe(res);
    else res.end();
  } catch (error) {
    if (!res.headersSent) res.status(502).send(String(error).slice(0, 120));
    else res.destroy(error);
  }
});

app.head('/stream-hls', async (req, res) => {
  const { src, referer = '' } = req.query;
  let url = safeMediaUrl(String(src || ''));
  if (!url || !/^https:\/\/(?:[\w-]+\.)*vidzy\.(?:org|net)\//i.test(String(referer))) return res.sendStatus(400);
  try {
    const upstream = await fetch(url, { method: 'HEAD', headers: { Referer: String(referer), Origin: new URL(String(referer)).origin, 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) });
    res.status(upstream.status);
    for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const value = upstream.headers.get(header);
      if (value) res.set(header, value);
    }
    return res.end();
  } catch { return res.sendStatus(502); }
});

app.options('/stream-hls', (req, res) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Range, Content-Type', 'Access-Control-Max-Age': '600' });
  res.sendStatus(204);
});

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
