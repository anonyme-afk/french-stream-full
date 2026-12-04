'use strict';
// Données de travail en mémoire uniquement : toute recherche repart des sites
// sources et aucun catalogue, épisode ou lien n'est écrit sur le disque.
const store = { contents: {}, pages: {}, episodes: [], streamCache: {}, diagnostics: [], crawlLog: [] };

function save() {} // Conserve l'interface d'écriture sans persistance locale.

const { norm } = require('./utils/normalize');

function upsertContent(c) {
  const previous = store.contents[c.id] || {};
  store.contents[c.id] = {
    id: c.id, title: c.title || previous.title, title_norm: norm(c.title || previous.title || ''),
    altTitles: [...new Set([...(previous.altTitles || []), ...(c.altTitles || [])])], year: c.year || previous.year || null, type: c.type || previous.type,
    synopsis: c.synopsis || previous.synopsis || null, poster: c.poster || previous.poster || null, background: c.background || previous.background || null,
    genres: c.genres && c.genres.length ? c.genres : (previous.genres || []), lang: c.lang || previous.lang || 'fr', updatedAt: Date.now()
  };
  save();
  return c.id;
}

function upsertEpisode(contentId, video) {
  if (!contentId || video?.season == null || video?.episode == null) return;
  let existing = store.episodes.find((item) => item.contentId === contentId && Number(item.season) === Number(video.season) && Number(item.episode) === Number(video.episode));
  if (!existing) {
    existing = { contentId, season: Number(video.season), episode: Number(video.episode), title: video.title || null, poster: video.poster || video.thumbnail || null, pageUrl: video.pageUrl || null };
    store.episodes.push(existing);
  } else {
    existing.title = existing.title || video.title || null;
    existing.poster = existing.poster || video.poster || video.thumbnail || null;
    existing.pageUrl = existing.pageUrl || video.pageUrl || null;
  }
  save();
  return existing;
}

function upsertPage(p, persist = true) {
  store.pages[p.url] = {
    url: p.url, site: p.site, contentId: p.contentId || null,
    season: p.season ?? null, episode: p.episode ?? null,
    episodeTitle: p.episodeTitle || null, status: p.status || 0,
    error: p.error || null, crawledAt: Date.now()
  };
  if (p.contentId && p.season != null && p.episode == null) {
    const baseUrl = String(p.url).split('#')[0];
    const prefix = `${baseUrl}#s=${p.season}&ep=`;
    const legacy = Object.keys(store.pages).filter((url) => url.startsWith(prefix) && store.pages[url].contentId === p.contentId);
    for (const url of legacy) delete store.pages[url];
  }
  if (p.contentId && p.season != null && p.episode != null) {
    if (p.episodePoster) {
      upsertEpisode(p.contentId, { season: p.season, episode: p.episode, title: p.episodeTitle, poster: p.episodePoster, pageUrl: p.url });
    }
    if (!store.episodes.find((e) => e.contentId === p.contentId && e.season === p.season && e.episode === p.episode)) {
      store.episodes.push({ contentId: p.contentId, season: p.season, episode: p.episode, title: p.episodeTitle || null, poster: p.episodePoster || null, pageUrl: p.url });
    }
  }
  if (persist) save();
}

function upsertPages(pages) {
  for (const page of pages || []) upsertPage(page, false);
  if (pages && pages.length) save();
}

function getContent(id) { return store.contents[id] || null; }
function contentsByType(type, limit = 30) {
  return Object.values(store.contents).filter((c) => c.type === type).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}
function episodesFor(contentId) {
  return store.episodes.filter((e) => e.contentId === contentId).sort((a, b) => a.season - b.season || a.episode - b.episode);
}
function allContents() { return Object.values(store.contents); }

function logDiag(site, page, op, kind, message) {
  store.diagnostics.push({ site, page, op, kind, message: String(message).slice(0, 500), at: new Date().toISOString() });
  store.diagnostics = store.diagnostics.slice(-500);
  save();
}
function logCrawl(site, url, op, status, detail) {
  store.crawlLog.push({ site, url, op, status, detail: String(detail || '').slice(0, 300), at: new Date().toISOString() });
  store.crawlLog = store.crawlLog.slice(-500);
  save();
}

function getCache(pageUrl) { return store.streamCache[pageUrl] || null; }
function setCache(pageUrl, data) {
  // Cache RAM bornée pour ne pas gonfler pendant les longues sessions Render.
  if (!Object.prototype.hasOwnProperty.call(store.streamCache, pageUrl) && Object.keys(store.streamCache).length >= 1000) {
    delete store.streamCache[Object.keys(store.streamCache)[0]];
  }
  store.streamCache[pageUrl] = { ...data, verifiedAt: Date.now() };
}

module.exports = { upsertContent, upsertEpisode, upsertPage, upsertPages, getContent, contentsByType, episodesFor, allContents, logDiag, logCrawl, getCache, setCache, store };
