'use strict';
// Indexeur JSON : recherche normalisee + score anti-faux-amis.
const store = require('./store');
const { norm, score } = require('./utils/normalize');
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

function searchIndex(query, type, limit = 20) {
  const qn = norm(query);
  const rows = store.allContents().filter((r) => !type || r.type === type);
  const scored = rows.map((r) => {
    const cands = [r.title, ...(r.altTitles || [])];
    let best = 0;
    for (const c of cands) best = Math.max(best, score(query, c, { candYear: r.year }));
    const words = qn.split(' ').filter((w) => w.length > 2);
    if (words.length && words.every((w) => r.title_norm.includes(w))) best = Math.min(1, best + 0.08);
    return { ...r, _score: best };
  }).filter((r) => r._score >= 0.4).sort((a, b) => b._score - a._score).slice(0, limit);
  return scored;
}

function pagesForContent(contentId) {
  return Object.values(store.store.pages).filter((p) => p.contentId === contentId);
}

module.exports = { indexResult, searchIndex, pagesForContent, episodePagesForItem, canonicalSeriesTitle, contentId };
