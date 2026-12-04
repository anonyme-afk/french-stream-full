'use strict';
// Registre éphémère des fiches trouvées en direct, nécessaire aux appels
// Stremio meta/stream qui suivent une réponse catalogue.
const store = require('./store');
const { norm } = require('./utils/normalize');
const { explicitSeasonNumberFromTitle } = require('./utils/episodes');

function canonicalSeriesTitle(title) {
  return String(title || '')
    .replace(/\s*(?:[-–—:]+\s*)?(?:saison|season)\s*\d+(?:\s*[-–—:]\s*(?:19|20)\d{2})?\s*$/i, '')
    .replace(/\s*(?:[-–—:]+\s*)?(?:special episodes?|specials?|episodes?\s+sp[eé]ciaux|sp[eé]cial(?:e|es)?|oavs?|ovas?|bonus|hors[-\s]s[eé]rie)\s*$/i, '').trim();
}

function contentId(site, url, type, title) {
  const crypto = require('crypto');
  const identity = type === 'series'
    ? `${site}|series|${norm(canonicalSeriesTitle(title)).replace(/[^a-z0-9]/g, '')}`
    : `${site}|${url}`;
  const h = crypto.createHash('sha1').update(identity).digest('hex').slice(0, 16);
  return `fsf:${site}:${h}`;
}

function episodePagesForItem(item, site, id) {
  return (Array.isArray(item.episodes) ? item.episodes : []).map(ep => {
    store.upsertEpisode(id, { season: ep.season, episode: ep.episode, title: ep.title, poster: ep.poster || ep.thumbnail, pageUrl: item.url });
    return ({
      url: `${item.url}#s=${ep.season ?? 1}&ep=${ep.episode}&v=${(ep.version || 'vf').toLowerCase()}`,
      site, contentId: id, season: ep.season, episode: ep.episode, episodeTitle: ep.title, episodePoster: ep.poster || ep.thumbnail || null, status: 200
    });
  });
}

function indexResult(site, item, type) {
  const actualType = type || item.type || 'movie';
  const title = actualType === 'series' ? canonicalSeriesTitle(item.title) : item.title;
  const altTitles = [...new Set([...(item.altTitles || []), ...(title !== item.title ? [item.title] : [])])];
  const id = contentId(site, item.url, actualType, item.title);
  store.upsertContent({ id, title, altTitles, year: item.year, type: actualType, synopsis: item.synopsis, poster: item.poster, background: item.background, genres: item.genres });
  store.upsertPage({ url: item.url, site, contentId: id, season: item.season ?? explicitSeasonNumberFromTitle(item.title), episode: item.episode ?? null, status: 200 });
  const episodePages = episodePagesForItem(item, site, id);
  if (episodePages.length) {
    store.upsertPages(episodePages);
  }
  return id;
}

function pagesForContent(contentId) {
  return Object.values(store.store.pages).filter((p) => p.contentId === contentId);
}

module.exports = { indexResult, pagesForContent, episodePagesForItem, canonicalSeriesTitle, contentId };
