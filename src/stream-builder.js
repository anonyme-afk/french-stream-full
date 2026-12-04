'use strict';

// Construction des objets de flux Stremio à partir des pages sources.
// - Découplé de resolveDirectStream pour tester indépendamment.
// - Respecte le contrat SDK : url = média direct, externalUrl = page lecteur,
//   behaviorHints.notWebReady cohérent avec proxyHeaders.

const store = require('./store');
const { probeStream } = require('./probe');
const { resolveDirectStream } = require('./stream-resolver');
const { resolveEmbed } = require('./embed-resolver');
const log = require('./logger');
const streamCache = require('./stream-cache');

function refererFor(site) {
  return `https://${site}/`;
}

function langStr(s) {
  return (s.lang ? s.lang.toUpperCase() : 'FR');
}

function hostName(s, p) {
  return (s.host || p.site || 'Source').toUpperCase();
}

function epTag(s, want) {
  if (s.episode == null) return '';
  const sn = Number(s.season ?? want.season ?? 1);
  if (sn === 0) return ` Spécial ${s.episode}`;
  return ` S${sn} Ep ${s.episode}`;
}

function streamLabel(title, epTag, hostName, quality) {
  return `${title}${epTag}\n${hostName} • ${quality || 'HD'} (Direct)`;
}

function readerLabel(title, epTag, hostName, quality) {
  return `${title}${epTag}\n${hostName} • ${quality || 'HD'} (Lecteur)`;
}

function directFilename(url) {
  try {
    const leaf = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return /\.(?:mp4|m4v|mov|mkv|avi|webm|ts)$/i.test(leaf) ? leaf : null;
  } catch {
    return null;
  }
}

function nativeMediaUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && /\.(?:mp4|m3u8|mpd)(?:$|[?#])/i.test(parsed.href);
  } catch {
    return false;
  }
}

function makeDirectStream(title, epTag, hostName, quality, directUrl, lang, sourceReferer, bingeGroup, proxyHeaders) {
  const parsed = (() => { try { return new URL(directUrl); } catch { return null; } })();
  const filename = directFilename(directUrl);
  const behaviorHints = {
    notWebReady: !!proxyHeaders || !parsed || parsed.protocol !== 'https:' || !/\.mp4$/i.test(parsed.pathname),
    ...(bingeGroup ? { bingeGroup } : {}),
    ...(filename ? { filename } : {}),
  };
  if (proxyHeaders) {
    behaviorHints.proxyHeaders = proxyHeaders;
  }
  return {
    name: `FSF [${langStr({ lang })}]`,
    title: streamLabel(title, epTag, hostName, quality),
    url: directUrl,
    behaviorHints,
  };
}

function makeExternalStream(title, epTag, hostName, quality, externalUrl, lang, bingeGroup) {
  return {
    name: `FSF [${langStr({ lang })}]`,
    title: readerLabel(title, epTag, hostName, quality),
    externalUrl,
    behaviorHints: {
      notWebReady: true,
      ...(bingeGroup ? { bingeGroup } : {}),
    },
  };
}

/**
 * Construit les objets de flux Stremio à partir des pages sources.
 * @param {Array} pages - Pages de contenu indexées
 * @param {Object} want - { season, episode, version }
 * @param {Object} ctx - { adapters, SITES, refererFor }
 * @returns {Promise<Array>} Flux Stremio conformes au SDK
 */
async function buildStreams(pages, want = {}, ctx = {}) {
  const { adapters, SITES } = ctx;
  const referer = ctx.refererFor || refererFor;
  const streams = [];

  // Les fiches de séries gardent une entrée par épisode, mais elles partagent
  // toutes la même page source. La traiter une seule fois évite des centaines
  // de requêtes identiques vers l'API des épisodes.
  const distinctPages = uniqueContentPages(pages || []);
  const matchingPages = want.episode != null && want.season != null
    ? distinctPages.filter((p) => p.season == null || Number(p.season) === Number(want.season))
    : distinctPages;
  for (const p of matchingPages) {
  const cacheKey = streamCacheKey(p.url, want);
  const cached = streamCache.get(cacheKey);
  if (cached && cached.ok) { streams.push(...cached.items); continue; }
  try {
    const ad = adapters && adapters[p.site];
    if (!ad) continue;

    let title = '';
    let list = [];

    if (want.episode != null) {
      const pageBase = p.url.split('#')[0];
      const res = await ad.sourcesForEpisode(pageBase, want.episode, want.version || null, want.season);
      title = res.title;
      list = res.sources || [];
    } else {
      const detail = await ad.extractContent(p.url.split('#')[0]);
      title = detail.title;
      list = detail.sources || [];
    }

      // Déduplication par URL
      const seenUrls = new Set();
      list = list.filter((s) => !seenUrls.has(s.url) && seenUrls.add(s.url));

      const ref = referer(p.site);
      const resolvePromises = list.slice(0, 8).map(async (s) => {
        const lang = s.lang || 'fr';
        const hn = hostName(s, p);
        const epT = epTag(s, want);
        const bingeGroup = s.season && s.episode ? `${s.site || ''}:${s.season}:${s.episode}` : null;
        const sourceReferer = /^https?:\/\//i.test(p.url) ? p.url : ref;

        try {
          const isDirectMedia = nativeMediaUrl(s.url);
          const direct = isDirectMedia
            ? { url: s.url, streamType: s.url.includes('.m3u8') ? 'hls' : 'mp4' }
            : await resolveDirectStream(s.url, sourceReferer);
          if (direct && direct.url) {
            const probe = await probeStream(direct.url, sourceReferer);
            if (probe.isTooSmall) {
              log.warn(p.site, 'stream-filter', `Filtre dummy: ${direct.url} (${probe.reason || ''})`);
              return null;
            }
            if (probe.compatible) {
              const proxyHeaders = isDirectMedia ? null : {
                request: {
                  Referer: s.url,
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'
                }
              };
              // Conserver la playlist HLS maître pour laisser Stremio choisir
              // la meilleure qualité disponible selon le réseau/lecteur.
              const playableUrl = direct.streamType === 'hls' ? direct.url : (probe.variantUrl || direct.url);
              return makeDirectStream(title, epT, hn, s.quality, playableUrl, lang, sourceReferer, bingeGroup, proxyHeaders);
            }
            if (!probe.isTooSmall && nativeMediaUrl(direct.url)) {
              // Certains hébergeurs refusent les sondes du serveur mais
              // autorisent le lecteur Stremio. On fournit le flux direct en
              // premier et garde la page du lecteur en secours.
              const proxyHeaders = {
                request: {
                  Referer: isDirectMedia ? sourceReferer : s.url,
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'
                }
              };
              return [
                makeDirectStream(title, epT, hn, s.quality, direct.url, lang, sourceReferer, bingeGroup, proxyHeaders),
                makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup)
              ];
            }
          }

          // Ne pas retélécharger un fichier vidéo entier comme s'il s'agissait
          // d'une page HTML si le contrôle du lien direct a échoué.
          if (isDirectMedia) return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);

          // Essai de résolution d'embed : extraire le flux .mp4/.m3u8 depuis la page HTML
          try {
            const embedded = await resolveEmbed(s.url, { referer: sourceReferer });
            if (embedded && embedded.url) {
              const probe = await probeStream(embedded.url, s.url);
              if (!probe.compatible && !probe.isTooSmall && nativeMediaUrl(embedded.url)) {
                const proxyHeaders = {
                  request: {
                    Referer: s.url,
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'
                  }
                };
                return [
                  makeDirectStream(title, epT, hn, s.quality, embedded.url, lang, sourceReferer, bingeGroup, proxyHeaders),
                  makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup)
                ];
              }
              if (!probe.compatible || probe.isTooSmall) {
                return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);
              }
              const proxyHeaders = {
                request: {
                  Referer: s.url,
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36'
                }
              };
              const playableUrl = embedded.streamType === 'hls' ? embedded.url : (probe.variantUrl || embedded.url);
              return makeDirectStream(title, epT, hn, s.quality, playableUrl, lang, sourceReferer, bingeGroup, proxyHeaders);
            }
          } catch (e) {
            log.warn(p.site, 'resolve-embed', `Fail embed ${s.url}: ${String(e).slice(0, 100)}`);
          }

          // Pas de flux direct compatible : fallback externalUrl
          return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);
        } catch (e) {
          log.warn(p.site, 'resolve', `Fail ${s.url}: ${String(e).slice(0, 100)}`);
          return null;
        }
      });

      const results = await Promise.allSettled(resolvePromises);
      const items = [];
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) {
          items.push(...(Array.isArray(r.value) ? r.value : [r.value]));
        }
      }

      const cacheKey = streamCacheKey(p.url, want);
      streamCache.set(cacheKey, { ok: items.length > 0, items });
      for (const it of items) streams.push(it);
    } catch (e) {
      log.error(p.site, 'stream', String(e).slice(0, 300), { page: p.url });
    }
  }

  // Déduplication finale par URL de stream
  const seen = new Set();
  return streams.filter((s) => {
    const k = s.url || s.externalUrl;
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function streamCacheKey(pageUrl, want) {
  const season = want.season ?? 0;
  const episode = want.episode ?? 0;
  const version = want.version ?? 'null';
  return `${pageUrl}|S${season}|E${episode}|V${version}`;
}

function parseContentVideoId(id) {
  if (!id || typeof id !== 'string') return null;
  // Format 1: fsf:<site>:<hash>:S<season>E<episode>  (ex: fsf:anime:abcd1234:S1E2)
  // Format 2: fsf:<site>:<hash>:<season>:<episode>   (ex: fsf:anime:abcd1234:1:2)
  let m = id.match(/^fsf:([^:]+):([0-9a-f]+)(?::S(\d+)E(\d+))?$/i);
  if (!m) {
    m = id.match(/^fsf:([^:]+):([0-9a-f]+):(\d+):(\d+)$/i);
  }
  if (!m) return null;
  return {
    contentId: `fsf:${m[1]}:${m[2]}`,
    season: m[3] ? parseInt(m[3], 10) : null,
    episode: m[4] ? parseInt(m[4], 10) : null,
  };
}

function uniqueContentPages(pages) {
  const seen = new Set();
  return pages.filter((p) => {
    let key = p.url;
    try {
      const parsed = new URL(p.url);
      parsed.hash = '';
      key = parsed.href;
    } catch {}
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = { buildStreams, streamCacheKey, parseContentVideoId, uniqueContentPages, makeDirectStream, makeExternalStream };
