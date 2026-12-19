'use strict';

// Logique commune des ressources Stremio (catalog / meta / stream).
// Les deux points d'entrée (addon.js et stream-proxy.js) la partagent : une
// seule implémentation, donc plus de divergence entre local et Render.

const store = require('./store');
const { indexResult, pagesForContent } = require('./indexer');
const { searchVariantsWithFallback, bestSearchMatch } = require('./utils/normalize');
const { fetchText } = require('./http');
const cinemeta = require('./cinemeta');
const log = require('./logger');
const { buildStreams, uniqueContentPages, parseContentVideoId } = require('./stream-builder');
const { discoverMovieSeriesBase } = require('./site-discovery');
const { explicitSeasonNumberFromTitle } = require('./utils/episodes');
const { createSearchCache } = require('./search-cache');
const { createBreaker } = require('./breaker');

const IMDB_CACHE_TTL_MS = 3600_000;
const IMDB_CACHE_MAX = 1000;
const SEARCH_TIMEOUT_MS = 15000;
const MAX_SEARCH_RESULTS = 30;
// Chaque candidat coûte une requête de détection au même site : à 8 candidats,
// une seule recherche Stremio envoyait une dizaine de requêtes et déclenchait
// le 429. Les cartes les mieux classées suffisent, les suivantes étant des
// homonymes lointains.
const MAX_CANDIDATES = 5;
const RESOLUTION_CACHE_TTL_MS = 10 * 60 * 1000;
const EMPTY_RESULT_TTL_MS = 2 * 60 * 1000;
const RESOLUTION_CACHE_MAX = 500;

function streamResult(streams) {
  return { streams };
}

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

// ─── Cache IMDB ID → nom (évite de re-requêter Cinemeta à chaque stream) ───
function createImdbLookup() {
  const cache = new Map();
  return async function getImdbEntry(imdbId, type) {
    const key = `${imdbId}:${type}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.ts < IMDB_CACHE_TTL_MS) return cached;
    if (cached) cache.delete(key);
    try {
      const res = await fetchText(`https://v3-cinemeta.strem.io/meta/${type}/${imdbId}.json`, { timeout: 5000, retries: 0 });
      if (res.ok) {
        const data = JSON.parse(res.text);
        if (data && data.meta) {
          const entry = { name: data.meta.name, meta: data.meta, ts: Date.now() };
          // Cache borné : sans plafond, il grandit pendant toute la vie du process.
          if (cache.size >= IMDB_CACHE_MAX && !cache.has(key)) {
            cache.delete(cache.keys().next().value);
          }
          cache.set(key, entry);
          return entry;
        }
      }
    } catch { /* Cinemeta indisponible : l'appelant retombe sur le cache local */ }
    return null;
  };
}

// ─── Recherche parallèle sur toutes les sources ───
function createSearchAll({ SITES, adapters }) {
  // `config/sites.json` annonce cacheSearchMinutes depuis toujours, mais rien
  // n'était mémorisé : chaque recherche Stremio relançait une dizaine de
  // requêtes (une par site, puis une détection de type par candidat). Les
  // sites sources répondent 429 à ce rythme, d'où des recherches vides.
  const configuredMinutes = Number(SITES.settings && SITES.settings.cacheSearchMinutes);
  const cache = createSearchCache({
    ttlMs: (Number.isFinite(configuredMinutes) && configuredMinutes > 0 ? configuredMinutes : 60) * 60 * 1000
  });
  // Une source qui répond 429 reste bloquée un moment ; continuer à l'interroger
  // à chaque recherche entretenait le blocage. Le disjoncteur la met de côté :
  // la recherche suivante est servie par l'autre source, immédiatement.
  const breaker = createBreaker();
  // La détection de type retéléchargeait la même fiche à chaque recherche
  // (jusqu'à huit fois pour une seule requête). Le résultat ne change pas
  // d'une minute à l'autre : une page déjà vue ne coûte plus rien.
  const typeCache = new Map();
  const TYPE_CACHE_MAX = 500;
  const detectTypeCached = async (ad, key, url) => {
    if (typeCache.has(url)) return typeCache.get(url);
    const actualType = await ad.detectContentType(url);
    if (actualType) {
      if (typeCache.size >= TYPE_CACHE_MAX) typeCache.delete(typeCache.keys().next().value);
      typeCache.set(url, actualType);
    }
    return actualType;
  };

  return async function searchAll(query, type, opts = {}) {
    // L'année vient de Cinemeta quand Stremio appelle la fiche. Elle sert à
    // reconnaître un titre traduit (« The Shawshank Redemption » → « Les Évadés »),
    // cas où aucun rapprochement de texte n'est possible.
    const year = opts.year || null;
    const key = `${String(query || '').trim().toLowerCase()}|${type}|${year || ''}`;
    return cache.run(key, () => runSearchQuery(query, type, year));
  };

  async function runSearchQuery(query, type, queryYear) {
    const discoveryPromise = discoverMovieSeriesBase(SITES, adapters);
    const found = new Map();

    const promises = Object.entries(adapters).map(async ([key, ad]) => {
      // Source mise de côté : on n'envoie rien, et ce n'est pas une panne de
      // la recherche en cours (l'autre source répond).
      if (breaker.isOpen(key)) {
        return { ok: true, skipped: true, results: [], error: 'source momentanément bloquée' };
      }
      try {
        if (key === 'movies') {
          // La découverte fournit le domaine courant. Si elle échoue alors que
          // l'adaptateur a déjà une adresse (dernier domaine connu, ou
          // configuration explicite), on continue : jeter les résultats d'une
          // source qui répond pourtant laisserait l'utilisateur devant un
          // écran vide.
          const status = await discoveryPromise;
          // On ne bloque la recherche que si l'adaptateur n'a réellement
          // aucune adresse à interroger.
          if (!status.ok && !ad.baseUrl) {
            throw new Error(status.error || 'Domaine films/séries introuvable');
          }
        }
        let candidates = [];
        const variants = searchVariantsWithFallback(query);
        let lastError = null;
        // Une variante déjà interrogée pour cette recherche n'est pas redemandée
        // au site (chaque requête compte pour sa limite de débit).
        const tried = new Set();
        for (const variant of variants.slice(0, 2)) {
          const key = String(variant).trim().toLowerCase();
          if (!key || tried.has(key)) continue;
          tried.add(key);
          try {
            const batch = await ad.search(variant);
            candidates = bestSearchMatch(variant, batch, type, { queryYear }).slice(0, MAX_CANDIDATES);
            if (candidates.length) { lastError = null; break; }
          } catch (error) {
            // Une variante qui échoue (403, limite) ne doit pas empêcher la
            // suivante d aboutir : « The Super Mario » échouait et le
            // disjoncteur bloquait alors « Super Mario », pourtant valide.
            lastError = error;
          }
        }
        if (lastError) throw lastError;
        const items = [];
        for (const { item, score } of candidates) {
          let actualType = item.type || 'series';
          if (typeof ad.detectContentType === 'function') {
            // La page elle-même décide : un titre contenant « film » ne suffit
            // pas, et une fiche anime intitulée « … le film » doit le rester.
            // Vaut pour toutes les sources, anime compris : sans cela, un
            // film d'anime demandé comme film ne ressortait jamais.
            actualType = await detectTypeCached(ad, key, item.url);
            if (!actualType) continue;
          } else if (/\bfilm\b/i.test(item.title || '')) {
            actualType = 'movie';
          }
          if (actualType !== type) continue;
          const id = indexResult(key, { ...item, type: actualType }, actualType);
          items.push({ id, row: store.getContent(id), score });
        }
        breaker.close(key);
        return { ok: true, results: items };
      } catch (e) {
        if (breaker.isBlockingError(e)) breaker.open(key);
        log.error(key, 'search', String(e).slice(0, 300), { query });
        return { ok: false, error: String(e).slice(0, 300) };
      }
    });

    // Limite l'attente réseau et distingue une panne d'une recherche sans résultat.
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), SEARCH_TIMEOUT_MS); });
    const allResults = await Promise.race([Promise.allSettled(promises), timeout]);
    clearTimeout(timer);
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
    if (!successfulSources || (failedSources && !found.size)) {
      throw new Error('Les sites sources n’ont pas tous répondu ; impossible de confirmer une recherche sans résultat.');
    }
    return [...found.values()].sort((a, b) => b.score - a.score).slice(0, MAX_SEARCH_RESULTS);
  }
}

// ─── Cache de résolution des flux (Render : évite de tout refaire) ───
function createResolutionCache() {
  const cache = new Map();
  return {
    get(id) {
      const entry = cache.get(id);
      if (!entry) return null;
      if (Date.now() - entry.ts >= entry.ttl) { cache.delete(id); return null; }
      return entry.data;
    },
    set(id, data) {
      if (!cache.has(id) && cache.size >= RESOLUTION_CACHE_MAX) {
        cache.delete(cache.keys().next().value);
      }
      const empty = !data || !Array.isArray(data.streams) || data.streams.length === 0;
      cache.set(id, { data, ts: Date.now(), ttl: empty ? EMPTY_RESULT_TTL_MS : RESOLUTION_CACHE_TTL_MS });
    }
  };
}

function registerHandlers(builder, { SITES, adapters }) {
  const getImdbEntry = createImdbLookup();
  const searchAll = createSearchAll({ SITES, adapters });
  const resolutionCache = createResolutionCache();

  // Stremio n'envoie que du texte à la recherche catalogue, jamais l'année.
  // Or l'année est le seul repère fiable pour reconnaître un titre entièrement
  // traduit (« Attack on Titan » → « L'Attaque des Titans »). On la récupère via
  // Cinemeta, une fois par recherche, et seulement si la recherche directe ne
  // donne rien : dans le cas courant, cela ne coûte aucune requête de plus.
  async function yearForTitle(query, type) {
    try {
      const url = `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(query)}.json`;
      const res = await fetchText(url, { timeout: 5000, retries: 0 });
      if (!res.ok) return null;
      const metas = (JSON.parse(res.text) || {}).metas || [];
      const m = metas.find((x) => String(x.name || '').trim().toLowerCase() === String(query).trim().toLowerCase()) || metas[0];
      const year = String((m && (m.releaseInfo || m.year)) || '').match(/(?:19|20)\d{2}/);
      return year ? year[0] : null;
    } catch {
      return null;
    }
  }

  // Catalogue sans recherche : Stremio demande la grille dès qu'on ouvre
  // l'add-on, et il envoyait jusqu'ici une liste vide. L'utilisateur voyait
  // donc une grille vide et en concluait que l'add-on ne marchait plus, alors
  // que la recherche, elle, répondait. On lit maintenant le listing du site
  // (« /films/ », « /series/ »), avec la même indexation que la recherche pour
  // que la fiche et les flux suivent normalement.
  async function browseCatalog(type, skip) {
    await discoverMovieSeriesBase(SITES, adapters);
    const wanted = type === 'movie' ? adapters.movies : null;
    const ordered = [];
    const seen = new Set();

    for (const [key, ad] of Object.entries(adapters)) {
      // Le catalogue séries mélange les deux sources : les anime y sont publiés
      // comme des séries, exactement comme dans la recherche.
      if (type === 'series' && key !== 'anime' && key !== 'movies') continue;
      if (type === 'movie' && ad !== wanted) continue;
      if (typeof ad.browse !== 'function') continue;
      try {
        const items = await ad.browse(type);
        for (const item of items) {
          const actualType = item.type || type;
          if (actualType !== type) continue;
          const id = indexResult(key, { ...item, type: actualType }, actualType);
          if (seen.has(id)) continue;
          seen.add(id);
          const row = store.getContent(id);
          if (row) ordered.push(row);
        }
      } catch (e) {
        // Une source en panne ne doit pas vider la grille de l'autre.
        log.error(key, 'catalog-browse', String(e).slice(0, 300), { type });
      }
    }

    const start = Math.max(0, Number(skip) || 0);
    return ordered.slice(start, start + MAX_SEARCH_RESULTS);
  }

  builder.defineCatalogHandler(async (args) => {
    const q = (args.extra && args.extra.search) || '';
    // Catalogues Cinemeta : Stremio affiche leurs fiches officielles (`tt…`)
    // et notre handler de flux les résout ensuite, comme Torrentio.
    if (cinemeta.handles(args.type, args.id)) {
      return { metas: await cinemeta.fetchCatalog({ type: args.type, id: args.id, search: q, skip: args.extra && args.extra.skip }) };
    }
    if (!q.trim()) {
      try {
        const rows = await browseCatalog(args.type, args.extra && args.extra.skip);
        return { metas: rows.map((r) => toMeta(r)) };
      } catch (e) {
        log.error('catalog', 'browse', String(e).slice(0, 300), { type: args.type });
        return { metas: [] };
      }
    }
    try {
      let res = [];
      try {
        res = await searchAll(q, args.type);
      } catch (e) {
        log.error('catalog', 'search', String(e).slice(0, 300), { query: q, type: args.type });
      }
      if (!res.length) {
        // Second essai avec l'année : retrouve les titres traduits sans jamais
        // élargir la recherche quand elle a déjà répondu.
        const year = await yearForTitle(q, args.type);
        if (year) {
          try {
            res = await searchAll(q, args.type, { year });
          } catch (e) {
            log.error('catalog', 'search-year', String(e).slice(0, 300), { query: q, type: args.type, year });
          }
        }
      }
      return { metas: res.filter((r) => r.row).map((r) => toMeta(r.row)) };
    } catch (e) {
      // Une panne amont ne doit pas se transformer en erreur 500 côté Stremio.
      log.error('catalog', 'search', String(e).slice(0, 300), { query: q, type: args.type });
      return { metas: [] };
    }
  });

  builder.defineMetaHandler(async (args) => {
    await discoverMovieSeriesBase(SITES, adapters);
    if (String(args.id).startsWith('tt')) {
      const entry = await getImdbEntry(args.id, args.type);
      return { meta: (entry && entry.meta) || null };
    }

    const row = store.getContent(args.id);
    if (!row) return { meta: null };
    const meta = toMeta(row);
    const pages = pagesForContent(args.id);
    // Chaque saison ou spécial peut avoir sa propre URL tout en restant
    // regroupée sous le même contenu Stremio.
    for (const page of uniqueContentPages(pages)) {
      const ad = adapters[page.site];
      if (!ad) continue;
      const pageUrl = page.url.split('#')[0];
      try {
        const detail = await ad.extractContent(pageUrl);
        if (!detail) continue;
        if (detail.type === 'series' && meta.type !== 'series') {
          row.type = 'series';
          meta.type = 'series';
        }
        const seasonFallback = page.season ?? explicitSeasonNumberFromTitle(detail.title);
        if (detail.episodes && detail.episodes.length) {
          for (const ep of detail.episodes) {
            store.upsertEpisode(args.id, {
              season: ep.season ?? seasonFallback ?? 1, episode: ep.episode,
              title: ep.title, poster: ep.poster || ep.thumbnail, pageUrl
            });
          }
          store.upsertPages(detail.episodes.map((ep) => {
            const season = ep.season ?? seasonFallback ?? 1;
            return {
              url: `${pageUrl}#s=${season}&ep=${ep.episode}&v=${(ep.version || 'vf').toLowerCase()}`,
              site: page.site, contentId: args.id, season, episode: ep.episode,
              episodeTitle: ep.title, episodePoster: ep.poster || ep.thumbnail || null, status: 200
            };
          }));
        }
        store.upsertContent({
          ...row, title: row.title, type: meta.type,
          poster: row.poster || detail.poster, background: row.background || detail.background,
          synopsis: row.synopsis || detail.synopsis, genres: row.genres?.length ? row.genres : detail.genres
        });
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
          thumbnail: e.poster || (refreshed || row).poster || undefined,
          season: e.season,
          episode: e.episode
        });
      }
    }
    return { meta };
  });

  builder.defineStreamHandler(async (args) => {
    await discoverMovieSeriesBase(SITES, adapters);

    const cached = resolutionCache.get(args.id);
    if (cached) return cached;

    // Un identifiant natif inconnu (redémarrage Render, cache vidé) ne doit pas
    // être mis en cache : Stremio le remettrait à jour après une nouvelle
    // recherche, et une réponse vide figée bloquerait la lecture entre-temps.
    const cacheable = !String(args.id).startsWith('tt');
    const finish = (result) => {
      if (cacheable) resolutionCache.set(args.id, result);
      return result;
    };

    // Cas A : ID Cinemeta (tt0172495 ou tt0903747:1:2)
    if (String(args.id).startsWith('tt')) {
      try {
        const parts = String(args.id).split(':');
        const imdbId = parts[0];
        const season = parts[1] ? parseInt(parts[1], 10) : 1;
        const episode = parts[2] ? parseInt(parts[2], 10) : null;
        const entry = await getImdbEntry(imdbId, args.type);
        if (entry && entry.name) {
          // Année Cinemeta : seul moyen sûr de reconnaître un titre traduit.
          const entryYear = String(entry.meta && (entry.meta.year || entry.meta.releaseInfo) || '').match(/(?:19|20)\d{2}/);
          const searchRes = await searchAll(entry.name, args.type, { year: entryYear ? entryYear[0] : null });
          for (const sr of searchRes.slice(0, 3)) {
            if (!sr.row) continue;
            const pages = pagesForContent(sr.row.id);
            if (!pages.length) continue;
            const streams = await buildStreams(pages, { season, episode, version: null }, { adapters, SITES });
            if (streams.length) return finish(streamResult(streams));
          }
        }
      } catch (e) {
        log.error('cinemeta', 'stream', String(e).slice(0, 300), { id: args.id });
      }
      return finish(streamResult([]));
    }

    // Cas B : ID natif FSF (fsf:anime:hash ou fsf:anime:hash:S1E2)
    const video = parseContentVideoId(args.id);
    if (!video) return streamResult([]);
    const pages = pagesForContent(video.contentId);
    if (!pages.length) return streamResult([]);
    const streams = await buildStreams(pages, { season: video.season, episode: video.episode, version: null }, { adapters, SITES });
    return finish(streamResult(streams));
  });

  return { searchAll };
}

module.exports = { registerHandlers, toMeta, streamResult, createSearchAll, createImdbLookup };
