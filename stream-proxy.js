'use strict';

// ═════════════════════════════════════════════════════════════════════════════
// French Stream Full Proxy — point d'entrée utilisé sur Render (`npm start`)
// Les handlers Stremio viennent de src/addon-core.js, partagé avec addon.js.
// ═════════════════════════════════════════════════════════════════════════════

const path = require('path');
const express = require('express');
const { addonBuilder, getRouter } = require('stremio-addon-sdk');
const landingTemplate = require('stremio-addon-sdk/src/landingTemplate');

const { loadSites, addonBaseUrl } = require('./src/config');
const store = require('./src/store');
const { MovieSeriesAdapter } = require('./src/adapters/movies');
const { AnimeAdapter } = require('./src/adapters/anime');
const { discoverMovieSeriesBase, getDiscoveryStatus } = require('./src/site-discovery');
const { createManifest } = require('./src/manifest');
const { registerHandlers } = require('./src/addon-core');
const { mountStreamHls } = require('./src/stream-relay');

const SITES = loadSites();
const adapters = {};
if (SITES.animeSite && SITES.animeSite.enabled) adapters.anime = new AnimeAdapter('anime', SITES.animeSite);
if (SITES.movieSeriesSite && SITES.movieSeriesSite.enabled) adapters.movies = new MovieSeriesAdapter('movies', SITES.movieSeriesSite);
// Précharge le domaine dynamique pendant le démarrage du service Render.
discoverMovieSeriesBase(SITES, adapters).catch(() => {});

const manifest = createManifest(addonBaseUrl());
const builder = new addonBuilder(manifest);
registerHandlers(builder, { SITES, adapters });
const addonInterface = builder.getInterface();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const publicDir = path.join(__dirname, 'public');

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  next();
});

mountStreamHls(app);

app.use(express.static(publicDir, { maxAge: '1d' }));

app.get('/health', async (req, res) => {
  const discovery = await discoverMovieSeriesBase(SITES, adapters);
  res.json({
    status: 'ok',
    version: manifest.version,
    gitCommit: process.env.RENDER_GIT_COMMIT || null,
    gitBranch: process.env.RENDER_GIT_BRANCH || null,
    contents: store.allContents().length,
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
