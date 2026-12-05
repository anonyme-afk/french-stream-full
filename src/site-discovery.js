'use strict';

// Découvre le domaine courant depuis la page relais stable. Le domaine cible
// n'est pas conservé dans la configuration versionnée.
const { fetchText } = require('./http');

const CACHE_TTL_MS = 5 * 60 * 1000;
let inFlight = null;
let memoryBaseUrl = null;
let memoryDiscoveredAt = 0;
let lastStatus = { ok: false, source: 'not-checked', baseUrl: null, checkedAt: null, error: null };

function anchorText(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/gi, '&')
    .replace(/&#0?39;/g, "'").replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

function findCurrentMovieSeriesUrl(html, referenceUrl) {
  const candidates = [];
  const anchors = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match;
  while ((match = anchors.exec(String(html || ''))) !== null) {
    const href = match[1].match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (!href) continue;
    const label = anchorText(match[2]);
    const priority = /regarder en streaming|watch now/.test(label) ? 3
      : /films?\s*(?:&|et)\s*s[eé]ries/.test(label) ? 2
      : /catalogue complet/.test(label) ? 1 : 0;
    if (!priority) continue;
    try {
      const url = new URL(href.replace(/&amp;/gi, '&'), referenceUrl);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      candidates.push({ url: url.origin, priority });
    } catch {}
  }
  candidates.sort((a, b) => b.priority - a.priority);
  const referenceHost = new URL(referenceUrl).hostname.toLowerCase();
  return candidates.find((item) => new URL(item.url).hostname.toLowerCase() !== referenceHost)?.url || null;
}

function findRedirectedMovieSeriesUrl(finalUrl, referenceUrl) {
  try {
    const final = new URL(finalUrl);
    const reference = new URL(referenceUrl);
    if (!['http:', 'https:'].includes(final.protocol)) return null;
    if (final.hostname.toLowerCase() === reference.hostname.toLowerCase()) return null;
    return final.origin;
  } catch {
    return null;
  }
}

function applyMovieBase(sites, adapters, baseUrl) {
  const cfg = sites.movieSeriesSite;
  cfg.baseUrl = baseUrl;
  cfg._reason = null;
  const adapter = adapters && adapters.movies;
  if (adapter) {
    adapter.baseUrl = baseUrl;
    adapter.cfg = cfg;
  }
  if (sites.redirectService) sites.redirectService.target = baseUrl;
}

// Cache négatif : si la page relais est en panne, inutile de la rejouer à
// chaque requête Stremio (catalogue, meta et stream l'appellent tous). Un échec
// est mémorisé quelques secondes pour laisser passer une rafale de requêtes.
const FAILURE_TTL_MS = 30 * 1000;
let lastFailureAt = 0;

async function discoverMovieSeriesBase(sites, adapters) {
  const cfg = sites.movieSeriesSite;
  if (!cfg || !cfg.enabled || !cfg.discoveryUrl) {
    lastStatus = { ok: !!cfg?.baseUrl, source: 'config', baseUrl: cfg?.baseUrl || null, checkedAt: Date.now(), error: null };
    return lastStatus;
  }
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const savedBase = memoryBaseUrl || cfg.baseUrl || '';
    if (savedBase && Date.now() - memoryDiscoveredAt < CACHE_TTL_MS) {
      applyMovieBase(sites, adapters, savedBase);
      lastStatus = { ok: true, source: 'memory-cache', baseUrl: savedBase, checkedAt: Date.now(), discoveredAt: memoryDiscoveredAt, error: null };
      return lastStatus;
    }
    if (!savedBase && lastFailureAt && Date.now() - lastFailureAt < FAILURE_TTL_MS) {
      return lastStatus;
    }

    try {
      const referenceUrl = cfg.discoveryUrl;
      const page = await fetchText(referenceUrl, { timeout: 5000, retries: 0 });
      if (!page.ok) throw new Error(`page relais HTTP ${page.status}`);
      const candidate = findRedirectedMovieSeriesUrl(page.url, referenceUrl)
        || findCurrentMovieSeriesUrl(page.text, referenceUrl);
      if (!candidate) throw new Error('lien Films & Séries introuvable sur la page relais');

      // La recherche réelle validera le catalogue. Éviter une requête de test
      // supplémentaire réduit le délai de démarrage sur Render gratuit.
      const verifiedBase = new URL(candidate).origin;
      const discoveredAt = Date.now();
      memoryBaseUrl = verifiedBase;
      memoryDiscoveredAt = discoveredAt;
      lastFailureAt = 0;
      applyMovieBase(sites, adapters, verifiedBase);
      lastStatus = { ok: true, baseUrl: verifiedBase, source: 'reference', checkedAt: Date.now(), discoveredAt, error: null };
      return lastStatus;
    } catch (error) {
      if (savedBase) {
        memoryBaseUrl = savedBase;
        memoryDiscoveredAt = Date.now();
        applyMovieBase(sites, adapters, savedBase);
        lastStatus = { ok: true, baseUrl: savedBase, source: 'last-known-good-memory', checkedAt: Date.now(), discoveredAt: memoryDiscoveredAt, error: String(error.message || error) };
        return lastStatus;
      }
      lastFailureAt = Date.now();
      cfg._reason = `découverte du domaine impossible : ${String(error.message || error).slice(0, 160)}`;
      lastStatus = { ok: false, baseUrl: null, source: 'reference', checkedAt: Date.now(), error: cfg._reason };
      return lastStatus;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

function getDiscoveryStatus() {
  const { baseUrl, ...safe } = lastStatus;
  let host = null;
  try { host = baseUrl ? new URL(baseUrl).host : null; } catch {}
  return { ...safe, host };
}

module.exports = { CACHE_TTL_MS, findCurrentMovieSeriesUrl, findRedirectedMovieSeriesUrl, discoverMovieSeriesBase, getDiscoveryStatus };
