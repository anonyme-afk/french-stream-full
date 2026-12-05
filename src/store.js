'use strict';
// Données de travail en mémoire uniquement : toute recherche repart des sites
// sources et aucun catalogue, épisode ou lien n'est écrit sur le disque.
//
// Les volumes sont bornés : sur Render le process reste vivant des heures, et
// sans plafond chaque recherche ajoutait des fiches et des pages définitivement.
const MAX_CONTENTS = 5000;
const MAX_PAGES = 20000;
const MAX_EPISODES = 50000;

const store = { contents: {}, pages: {}, episodes: [], diagnostics: [], crawlLog: [] };

const { norm } = require('./utils/normalize');

// Index secondaires : évitaient un parcours linéaire du tableau des épisodes à
// chaque écriture (une fiche de 250 épisodes coûtait 250 x 250 comparaisons).
const episodesByContent = new Map();

function episodeKeyOf(contentId, season, episode) {
  return `${contentId}|${season}|${episode}`;
}

function trimMap(map, max) {
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length - max; i++) delete map[keys[i]];
}

function reindexEpisodes() {
  episodesByContent.clear();
  for (const episode of store.episodes) {
    episodesByContent.set(episodeKeyOf(episode.contentId, episode.season, episode.episode), episode);
  }
}

function trimContents() {
  const ids = Object.keys(store.contents);
  if (ids.length <= MAX_CONTENTS) return;
  const removable = ids
    .sort((a, b) => (store.contents[a].updatedAt || 0) - (store.contents[b].updatedAt || 0))
    .slice(0, ids.length - MAX_CONTENTS);
  for (const id of removable) delete store.contents[id];
  store.episodes = store.episodes.filter((episode) => store.contents[episode.contentId]);
  reindexEpisodes();
}

function upsertContent(c) {
  if (!c || !c.id) return null;
  const previous = store.contents[c.id] || {};
  store.contents[c.id] = {
    id: c.id,
    title: c.title || previous.title,
    title_norm: norm(c.title || previous.title || ''),
    altTitles: [...new Set([...(previous.altTitles || []), ...(c.altTitles || [])])].slice(0, 20),
    year: c.year || previous.year || null,
    type: c.type || previous.type,
    synopsis: c.synopsis || previous.synopsis || null,
    poster: c.poster || previous.poster || null,
    background: c.background || previous.background || null,
    genres: c.genres && c.genres.length ? c.genres : (previous.genres || []),
    lang: c.lang || previous.lang || 'fr',
    updatedAt: Date.now()
  };
  if (Object.keys(store.contents).length > MAX_CONTENTS) trimContents();
  return c.id;
}

function upsertEpisode(contentId, video) {
  if (!contentId || video?.season == null || video?.episode == null) return null;
  const season = Number(video.season);
  const episode = Number(video.episode);
  const key = episodeKeyOf(contentId, season, episode);
  const existing = episodesByContent.get(key);

  if (!existing) {
    const created = {
      contentId, season, episode,
      title: video.title || null,
      poster: video.poster || video.thumbnail || null,
      pageUrl: video.pageUrl || null
    };
    store.episodes.push(created);
    episodesByContent.set(key, created);
    if (store.episodes.length > MAX_EPISODES) {
      store.episodes.splice(0, store.episodes.length - MAX_EPISODES);
      reindexEpisodes();
    }
    return created;
  }

  existing.title = existing.title || video.title || null;
  existing.poster = existing.poster || video.poster || video.thumbnail || null;
  existing.pageUrl = existing.pageUrl || video.pageUrl || null;
  return existing;
}

function upsertPage(p) {
  if (!p || !p.url) return;
  store.pages[p.url] = {
    url: p.url, site: p.site, contentId: p.contentId || null,
    season: p.season ?? null, episode: p.episode ?? null,
    episodeTitle: p.episodeTitle || null, status: p.status || 0,
    error: p.error || null, crawledAt: Date.now()
  };

  // Une page de saison (sans numéro d'épisode) remplace les pages d'épisode
  // héritées de la même URL : ce sont des restes d'un ancien indexage.
  if (p.contentId && p.season != null && p.episode == null) {
    const baseUrl = String(p.url).split('#')[0];
    const prefix = `${baseUrl}#s=${p.season}&ep=`;
    for (const url of Object.keys(store.pages)) {
      if (url.startsWith(prefix) && store.pages[url].contentId === p.contentId) delete store.pages[url];
    }
  }

  if (p.contentId && p.season != null && p.episode != null) {
    const existing = episodesByContent.get(episodeKeyOf(p.contentId, Number(p.season), Number(p.episode)));
    if (!existing) {
      upsertEpisode(p.contentId, {
        season: p.season, episode: p.episode,
        title: p.episodeTitle, poster: p.episodePoster, pageUrl: p.url
      });
    } else if (p.episodePoster) {
      existing.poster = existing.poster || p.episodePoster;
    }
  }

  if (Object.keys(store.pages).length > MAX_PAGES) trimMap(store.pages, MAX_PAGES);
}

function upsertPages(pages) {
  for (const page of pages || []) upsertPage(page);
}

function getContent(id) { return store.contents[id] || null; }

function episodesFor(contentId) {
  return store.episodes
    .filter((e) => e.contentId === contentId)
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
}

function allContents() { return Object.values(store.contents); }

function logDiag(site, page, op, kind, message) {
  store.diagnostics.push({ site, page, op, kind, message: String(message).slice(0, 500), at: new Date().toISOString() });
  if (store.diagnostics.length > 500) store.diagnostics.splice(0, store.diagnostics.length - 500);
}

function logCrawl(site, url, op, status, detail) {
  store.crawlLog.push({ site, url, op, status, detail: String(detail || '').slice(0, 300), at: new Date().toISOString() });
  if (store.crawlLog.length > 500) store.crawlLog.splice(0, store.crawlLog.length - 500);
}

module.exports = { upsertContent, upsertEpisode, upsertPage, upsertPages, getContent, episodesFor, allContents, logDiag, logCrawl, store };
