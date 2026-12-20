'use strict';

// Construction des objets de flux Stremio à partir des pages sources.
// - Découplé de resolveDirectStream pour tester indépendamment.
// - Respecte le contrat SDK : url = média direct, externalUrl = page lecteur,
//   behaviorHints.notWebReady cohérent avec proxyHeaders.

const { probeStream } = require('./probe');
const { resolveDirectStream } = require('./stream-resolver');
const { resolveEmbed } = require('./embed-resolver');
const { relayUrl, safeMediaUrl } = require('./hls');
const log = require('./logger');
const streamCache = require('./stream-cache');

const MAX_SOURCES_PER_PAGE = 8;
// Budget par source : au-delà, elle est abandonnée au profit de la suivante.
// Les hébergeurs HLS répondent lentement (2 à 11 s observés pour une seule
// playlist chez Vidzy) : un budget trop court jetait des sources valides et
// la fiche ressortait vide. Celui-ci borne une source vraiment muette.
const SOURCE_BUDGET_MS = 25000;
// Un hôte média qui vient de rater (timeout, connexion refusée) est mis de
// côté quelques minutes : sur une fiche, quatre lecteurs du même hôte mort
// coûtaient leur délai complet à chacun, soit plus de 40 s avant les sources
// vivantes. La sonde n'attend plus rien d'un hôte déjà condamné.
const HOST_COOLDOWN_MS = 3 * 60 * 1000;
const HOST_COOLDOWN_MAX = 5;
const hostCooldowns = new Map();
function hostOf(value) { try { return new URL(String(value)).hostname.toLowerCase(); } catch { return ''; } }
function hostDown(host) {
  const entry = hostCooldowns.get(host);
  return !!entry && Date.now() < entry;
}
function markHostDown(host) {
  if (!host) return;
  const strikes = ((hostCooldowns.get('strikes:' + host) || 0) + 1);
  hostCooldowns.set('strikes:' + host, Math.min(strikes, HOST_COOLDOWN_MAX));
  const wait = HOST_COOLDOWN_MS * Math.min(strikes, HOST_COOLDOWN_MAX);
  hostCooldowns.set(host, Date.now() + wait);
  if (hostCooldowns.size > 200) {
    const now = Date.now();
    for (const [key, until] of hostCooldowns) {
      if (!key.startsWith('strikes:') && until < now) hostCooldowns.delete(key);
    }
  }
}
function markHostOk(host) {
  if (!host) return;
  hostCooldowns.delete(host);
  hostCooldowns.delete('strikes:' + host);
}
// Même User-Agent complet que http.js : la variante tronquée se fait refuser
// en 403 par certains hébergeurs de playlist HLS.
const BROWSER_UA = require('./http').DEFAULT_UA;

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

function streamLabel(title, epTagValue, hostNameValue, quality) {
  return `${title}${epTagValue}\n${hostNameValue} • ${quality || 'HD'} (Direct)`;
}

function readerLabel(title, epTagValue, hostNameValue, quality) {
  return `${title}${epTagValue}\n${hostNameValue} • ${quality || 'HD'} (Lecteur)`;
}

function directFilename(url) {
  try {
    const leaf = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return /\.(?:mp4|m4v|mov|mkv|avi|webm|ts)$/i.test(leaf) ? leaf : null;
  } catch {
    return null;
  }
}

// Un média natif est un fichier vidéo servi tel quel : Stremio peut le lire
// sans passer par une page lecteur.
function nativeMediaType(url) {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return null;
    if (/\.m3u8$/i.test(parsed.pathname)) return 'hls';
    if (/\.(?:mp4|m4v|webm|mov)$/i.test(parsed.pathname)) return 'mp4';
    return null;
  } catch { return null; }
}

function makeDirectStream(title, epTagValue, hostNameValue, quality, directUrl, lang, sourceReferer, bingeGroup, proxyHeaders, extraHints = {}) {
  const parsed = (() => { try { return new URL(directUrl); } catch { return null; } })();
  const filename = directFilename(directUrl);
  const behaviorHints = {
    notWebReady: !!proxyHeaders || !parsed || parsed.protocol !== 'https:' || !/\.mp4$/i.test(parsed.pathname),
    ...(bingeGroup ? { bingeGroup } : {}),
    ...(filename ? { filename } : {}),
    ...extraHints,
  };
  if (proxyHeaders) behaviorHints.proxyHeaders = proxyHeaders;
  return {
    name: `FSF [${langStr({ lang })}]`,
    title: streamLabel(title, epTagValue, hostNameValue, quality),
    url: directUrl,
    behaviorHints,
  };
}

function nativeHlsHints(url, referer) {
  try {
    const parsed = new URL(url);
    return {
      request: {
        Referer: referer || `${parsed.origin}/`,
        Origin: parsed.origin,
        'User-Agent': BROWSER_UA
      }
    };
  } catch { return undefined; }
}

function makeExternalStream(title, epTagValue, hostNameValue, quality, externalUrl, lang, bingeGroup) {
  return {
    name: `FSF [${langStr({ lang })}]`,
    title: readerLabel(title, epTagValue, hostNameValue, quality),
    externalUrl,
    behaviorHints: {
      notWebReady: true,
      ...(bingeGroup ? { bingeGroup } : {}),
    },
  };
}

function streamCacheKey(pageUrl, want) {
  const season = want.season ?? 0;
  const episode = want.episode ?? 0;
  const version = want.version ?? 'null';
  return `${pageUrl}|S${season}|E${episode}|V${version}`;
}

function parseContentVideoId(id) {
  if (!id || typeof id !== 'string') return null;
  // Format 1: fsf:<site>:<hash>:S<season>E<episode>
  // Format 2: fsf:<site>:<hash>:<season>:<episode>
  let m = id.match(/^fsf:([^:]+):([0-9a-f]+)(?::S(\d+)E(\d+))?$/i);
  if (!m) m = id.match(/^fsf:([^:]+):([0-9a-f]+):(\d+):(\d+)$/i);
  if (!m) return null;
  return {
    contentId: `fsf:${m[1]}:${m[2]}`,
    season: m[3] ? parseInt(m[3], 10) : null,
    episode: m[4] ? parseInt(m[4], 10) : null,
  };
}

function uniqueContentPages(pages) {
  const seen = new Set();
  return (pages || []).filter((p) => {
    let key = p.url;
    try {
      const parsed = new URL(p.url);
      parsed.hash = '';
      key = parsed.href;
    } catch { /* URL relative : clé brute */ }
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Construit les objets de flux Stremio à partir des pages sources.
 * @param {Array} pages - Pages de contenu indexées
 * @param {Object} want - { season, episode, version }
 * @param {Object} ctx - { adapters, SITES, refererFor }
 * @returns {Promise<Array>} Flux Stremio conformes au SDK
 */
async function buildStreams(pages, want = {}, ctx = {}) {
  const { adapters } = ctx;
  const referer = ctx.refererFor || refererFor;
  const streams = [];

  // Les fiches de séries gardent une entrée par épisode, mais elles partagent
  // toutes la même page source. La traiter une seule fois évite des centaines
  // de requêtes identiques vers l'API des épisodes.
  const distinctPages = uniqueContentPages(pages);
  const matchingPages = want.episode != null && want.season != null
    ? distinctPages.filter((p) => p.season == null || Number(p.season) === Number(want.season))
    : distinctPages;

  const minHlsSeconds = want.episode != null ? 20 : undefined;

  for (const p of matchingPages) {
    const cacheKey = streamCacheKey(p.url, want);
    const cached = streamCache.get(cacheKey);
    if (cached && cached.ok) {
      streams.push(...cached.items);
      continue;
    }

    try {
      const ad = adapters && adapters[p.site];
      if (!ad) continue;

      const pageBase = p.url.split('#')[0];
      let title = '';
      let list = [];

      if (want.episode != null) {
        const res = await ad.sourcesForEpisode(pageBase, want.episode, want.version || null, want.season);
        title = res.title;
        list = res.sources || [];
      } else {
        const detail = await ad.extractContent(pageBase);
        title = detail.title;
        list = detail.sources || [];
      }

      // Déduplication par URL
      const seenUrls = new Set();
      list = list.filter((s) => s && s.url && !seenUrls.has(s.url) && seenUrls.add(s.url));
      // Les lecteurs connus pour donner un flux direct passent en premier :
      // c'est ce qui décide de la qualité perçue (lecture native ou lecteur
      // externe) quand la fiche annonce plus de sources qu'on n'en traite.
      // moviez en priorité après uqload : ses flux sont décodables (jeton P2 →
      // API → HLS uqload), et sans ce rang il tombait au 13e rang, coupé par
      // la limite de 8 sources.
      const priority = ['premium', 'fsvid', 'vidzy', 'uqload', 'moviez', 'mov', 'voe', 'dood', 'filemoon', 'vidoza', 'netu', 'luluvid'];
      const rank = (s) => {
        const text = String(s.host || s.url || '').toLowerCase();
        const index = priority.findIndex((p) => text.includes(p));
        return index < 0 ? priority.length : index;
      };
      list = [...list].sort((a, b) => rank(a) - rank(b));

      const ref = referer(p.site);
      const sourceReferer = /^https?:\/\//i.test(p.url) ? p.url : ref;

      const resolveOne = async (s) => {
        // Chaque source est bornée : sans cela, une page muette occupait le
        // créneau jusqu'à ses propres délais, et la fiche entière attendait.
        let timer;
        const budget = new Promise((resolve) => {
          timer = setTimeout(() => {
            log.warn(p.site, 'stream-budget', `Source abandonnée après ${SOURCE_BUDGET_MS} ms: ${s.url.slice(0, 80)}`);
            resolve(null);
          }, SOURCE_BUDGET_MS);
        });
        try {
          return await Promise.race([resolveSource(s), budget]);
        } finally {
          clearTimeout(timer);
        }
      };

      const resolveSource = async (s) => {
        const lang = s.lang || 'fr';
        const hn = hostName(s, p);
        const epT = epTag(s, want);
        const bingeGroup = s.season && s.episode ? `${s.site || ''}:${s.season}:${s.episode}` : null;
        // Pour une page lecteur (embed), le référent attendu est son propre
        // URL : uqload renvoyait une playlist « courte » avec le référent du
        // site (fs11.site) et une playlist valide avec le sien. Vidzy était
        // déjà traité ainsi ; c'est le cas de tous les hébergeurs.
        const embedPage = !/\.(?:mp4|m3u8)(?:$|[?#])/i.test(s.url);
        const selectedReferer = s.referer || (embedPage ? s.url : sourceReferer);
        const mediaHost = hostOf(s.url);
        // Hôte déjà condamné : la fiche reste utile, on ne re-télécharge pas
        // une page dont le serveur vient de refuser la connexion.
        if (hostDown(mediaHost)) {
          return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);
        }

        try {
          const directType = nativeMediaType(s.url);

          // HLS Vidzy : le relais signé sert la playlist et ses segments avec
          // le bon Referer, ce que Stremio ne sait pas faire seul.
          if (directType === 'hls' && /vidzy\./i.test(s.url)) {
            const probe = await probeStream(s.url, selectedReferer, { minHlsSeconds });
            if (probe.isTooSmall) {
              log.warn(p.site, 'stream-filter', `Filtre dummy: ${s.url} (${probe.reason || ''})`);
              return null;
            }
            if (probe.compatible) {
              return makeDirectStream(title, epT, hn, s.quality, relayUrl(new URL(s.url), selectedReferer), lang,
                sourceReferer, bingeGroup, { request: { 'User-Agent': BROWSER_UA } }, { proxyReason: 'hls-gateway' });
            }
            return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);
          }

          const direct = directType
            ? { url: s.url, streamType: directType }
            : await resolveDirectStream(s.url, selectedReferer);

          if (direct && direct.url) {
            markHostOk(mediaHost);
            const probe = await probeStream(direct.url, selectedReferer, { minHlsSeconds });
            if (probe.isTooSmall) {
              log.warn(p.site, 'stream-filter', `Filtre dummy: ${direct.url} (${probe.reason || ''})`);
              return null;
            }
            if (probe.compatible && probe.streamType !== 'dash') {
              // Un HLS qui exige un Referer ne peut pas être lu par Stremio
              // directement (ni Windows, ni l'app web n'envoient ce Referer),
              // et tous ses segments échoueraient en 403. Le relais, lui, le
              // sert avec les bons en-têtes et réécrit les segments.
              if (direct.streamType === 'hls' && safeMediaUrl(direct.url)) {
                // Le Referer attendu est celui de la page du lecteur d'origine
                // (l'embed vidzy/fsvid/uqload), pas celui du site source.
                const relayReferer = directType ? selectedReferer : s.url;
                return makeDirectStream(title, epT, hn, s.quality, relayUrl(new URL(direct.url), relayReferer), lang,
                  sourceReferer, bingeGroup, { request: { 'User-Agent': BROWSER_UA } }, { proxyReason: 'hls-gateway' });
              }
              const proxyHeaders = directType
                ? (direct.streamType === 'hls' ? nativeHlsHints(direct.url, selectedReferer) : { request: { Referer: selectedReferer, 'User-Agent': BROWSER_UA } })
                : { request: { Referer: s.url, 'User-Agent': BROWSER_UA } };
              // Garder la playlist maître : elle porte les pistes audio, les
              // sous-titres et les variantes que Stremio doit choisir lui-même.
              const streamHints = direct.streamType === 'hls'
                ? { ...proxyHeaders, response: { 'Access-Control-Allow-Origin': '*' } }
                : proxyHeaders;
              return makeDirectStream(title, epT, hn, s.quality, direct.url, lang, sourceReferer, bingeGroup, streamHints,
                directType ? { proxyReason: 'direct-stream-requires-referer' } : {});
            }
          }

          // Ne pas retélécharger un fichier vidéo entier comme s'il s'agissait
          // d'une page HTML si le contrôle du lien direct a échoué.
          if (directType) return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);

          // Essai de résolution d'embed : extraire le flux depuis la page HTML
          try {
            const embedded = await resolveEmbed(s.url, { referer: sourceReferer });
            if (embedded && embedded.url) {
              const embedReferer = /vidzy\./i.test(s.url) ? s.url : selectedReferer;
              const probe = await probeStream(embedded.url, embedReferer, { minHlsSeconds });
              if (!probe.compatible || probe.isTooSmall || probe.streamType === 'dash') {
                return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);
              }
              if (embedded.streamType === 'hls' && /vidzy\./i.test(embedded.url)) {
                return makeDirectStream(title, epT, hn, s.quality, relayUrl(new URL(embedded.url), embedReferer), lang,
                  sourceReferer, bingeGroup, { request: { 'User-Agent': BROWSER_UA } }, { proxyReason: 'hls-gateway' });
              }
              const hlsHeaders = embedded.streamType === 'hls'
                ? { request: { Referer: s.url, Origin: new URL(s.url).origin, 'User-Agent': BROWSER_UA }, response: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } }
                : { request: { Referer: s.url, 'User-Agent': BROWSER_UA } };
              return makeDirectStream(title, epT, hn, s.quality, embedded.url, lang, sourceReferer, bingeGroup, hlsHeaders);
            }
          } catch (e) {
            log.warn(p.site, 'resolve-embed', `Fail embed ${s.url}: ${String(e).slice(0, 100)}`);
          }

          // Pas de flux direct compatible : le lecteur externe reste proposé.
          return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);
        } catch (e) {
          log.warn(p.site, 'resolve', `Fail ${s.url}: ${String(e).slice(0, 100)}`);
          // Une panne réseau/timeout du lecteur condamne son hôte pour quelques
          // minutes : les autres sources du même hébergeur sur cette fiche
          // n'attendront pas leur délai pour rien.
          const text = String(e && e.message || e);
          if (/abort|timeout|fetch failed|ECONN|ENOTFOUND|socket hang up/i.test(text)) markHostDown(mediaHost);
          return makeExternalStream(title, epT, hn, s.quality, s.url, lang, bingeGroup);
        }
      };

      const results = await Promise.allSettled(list.slice(0, MAX_SOURCES_PER_PAGE).map(resolveOne));
      const items = [];
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) items.push(r.value);
      }

      streamCache.set(cacheKey, { ok: items.length > 0, items });
      streams.push(...items);
    } catch (e) {
      log.error(p.site, 'stream', String(e).slice(0, 300), { page: p.url });
    }
  }

  // Déduplication finale : deux sources peuvent pointer vers le même média.
  const seen = new Set();
  return streams.filter((s) => {
    const key = s.url || s.externalUrl;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  buildStreams, streamCacheKey, parseContentVideoId, uniqueContentPages,
  makeDirectStream, makeExternalStream, nativeMediaType, OUTBOUND_UA: BROWSER_UA
};
