#!/usr/bin/env node
'use strict';
// ═══════════════════════════════════════════════════════════════
// French-Stream-Full v2.5.1 — add-on Stremio (serveur de développement local)
// ═══════════════════════════════════════════════════════════════
// Les handlers Stremio vivent dans src/addon-core.js et sont partagés avec
// stream-proxy.js : un seul comportement, en local comme sur Render.

const path = require('path');
const express = require('express');
const { addonBuilder, getRouter } = require('stremio-addon-sdk');
const landingTemplate = require('stremio-addon-sdk/src/landingTemplate');
const { loadSites } = require('./src/config');
const store = require('./src/store');
const { AnimeAdapter } = require('./src/adapters/anime');
const { MovieSeriesAdapter } = require('./src/adapters/movies');
const { discoverMovieSeriesBase, getDiscoveryStatus } = require('./src/site-discovery');
const { resolveDirectStream } = require('./src/streams');
const { registerHandlers } = require('./src/addon-core');
const { mountStreamHls } = require('./src/stream-relay');
const { createManifest } = require('./src/manifest');
const { BASE_URL } = require('./src/config');

const SITES = loadSites();
const adapters = {};
if (SITES.animeSite && SITES.animeSite.enabled) adapters.anime = new AnimeAdapter('anime', SITES.animeSite);
if (SITES.movieSeriesSite && SITES.movieSeriesSite.enabled) adapters.movies = new MovieSeriesAdapter('movies', SITES.movieSeriesSite);
discoverMovieSeriesBase(SITES, adapters).catch(() => {});

const manifest = createManifest(BASE_URL);
const builder = new addonBuilder(manifest);
registerHandlers(builder, { SITES, adapters });

const app = express();
const PORT = Number(process.env.PORT) || 7000;
const publicDir = path.join(__dirname, 'public');

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  next();
});

app.use(express.static(publicDir, { maxAge: '1d' }));

// Le relais HLS doit exister aussi en local : sans lui, les playlists Vidzy
// protégées renvoyaient vers l'instance Render au lieu du serveur courant.
mountStreamHls(app);

// /play endpoint — fallback redirect (pour compatibilité)
app.get('/play', async (req, res) => {
  const source = req.query.source;
  if (!source) return res.status(400).send('Source manquante');
  try {
    const parentReferer = SITES.movieSeriesSite.baseUrl ? `${SITES.movieSeriesSite.baseUrl}/` : undefined;
    const direct = await resolveDirectStream(source, parentReferer);
    return res.redirect(307, (direct && direct.url) || source);
  } catch {
    return res.redirect(307, source);
  }
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    version: manifest.version,
    gitCommit: process.env.RENDER_GIT_COMMIT || null,
    gitBranch: process.env.RENDER_GIT_BRANCH || null,
    contents: store.allContents().length,
    adapters: Object.keys(adapters),
    movieSeriesDomain: getDiscoveryStatus()
  });
});

const addonInterface = builder.getInterface();
app.use(getRouter(addonInterface));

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
});
