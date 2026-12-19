// Campagne longue : lit data/campagne-1000.json, interroge l'addon réel,
// espacé de 25 s (cadence que le site accepte), et écrit un rapport JSONL
// reprenable (relancer le script continue là où il s'est arrêté).
const fs = require('fs');
const { loadSites } = require('./src/config');
const { AnimeAdapter } = require('./src/adapters/anime');
const { MovieSeriesAdapter } = require('./src/adapters/movies');
const { discoverMovieSeriesBase } = require('./src/site-discovery');
const { registerHandlers } = require('./src/addon-core');

const DELAY = Number(process.argv[2]) || 25000;
const LIMIT = Number(process.argv[3]) || Infinity;
const REPORT = 'data/campagne-1000-rapport.jsonl';
const CASES = JSON.parse(fs.readFileSync('data/campagne-1000.json', 'utf8'));
const done = new Set(fs.existsSync(REPORT) ? fs.readFileSync(REPORT, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).i) : []);

(async () => {
  const SITES = loadSites();
  const adapters = { anime: new AnimeAdapter('anime', SITES.animeSite), movies: new MovieSeriesAdapter('movies', SITES.movieSeriesSite) };
  await discoverMovieSeriesBase(SITES, adapters);
  const handlers = {};
  registerHandlers({ defineCatalogHandler: (fn) => { handlers.catalog = fn; }, defineMetaHandler: () => {}, defineStreamHandler: () => {} }, { SITES, adapters });

  let todo = 0;
  for (const [i, c] of CASES.entries()) {
    if (done.has(i) || todo >= LIMIT) continue;
    todo++;
    // le type vient de la famille : films -> movie, séries/anime -> series
    const type = c.family === 'films' ? 'movie' : 'series';
    const t0 = Date.now();
    let count = 0, top = null, error = null;
    try {
      const r = await handlers.catalog({ type, id: type === 'movie' ? 'fsf-movies' : 'fsf-series', extra: { search: c.q } });
      count = r.metas.length;
      top = r.metas[0] ? r.metas[0].name : null;
    } catch (e) { error = String(e.message).slice(0, 80); }
    const line = { i, q: c.q, family: c.family, group: c.group, type, count, top, error, ms: Date.now() - t0 };
    fs.appendFileSync(REPORT, JSON.stringify(line) + '\n');
    if (todo % 10 === 0) console.log(`${done.size + todo}/1000 (${c.group}) ${c.q} -> ${count}`);
    await new Promise((r) => setTimeout(r, DELAY));
  }
  console.log('lot terminé :', todo, 'cas cette fois-ci');
})();
