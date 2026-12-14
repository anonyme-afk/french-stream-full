'use strict';
// Probe vidéo : type réel, taille, et analyse de playlist HLS (durée).
// Écarte les faux flux (mp4 < 500 Ko, HLS < 120 s par défaut).
const { headCheck, DEFAULT_UA } = require('./http');

const MIN_MP4_BYTES = 500_000;
const MIN_HLS_SECONDS = 120;
// Un seul User-Agent pour tous les appels sortants. La variante tronquée
// (sans « (KHTML, like Gecko) » ni version complète) est refusée en 403 par
// certains hébergeurs de playlist, alors que la forme complète passe.
const UA = DEFAULT_UA;

async function probeResource(url, timeout, referer) {
  const head = await headCheck(url, timeout, referer);
  if (head.ok) return head;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout || 4000);
  try {
    const headers = { 'User-Agent': UA, Range: 'bytes=0-0' };
    if (referer) {
      headers.Referer = referer;
      try { headers.Origin = new URL(referer).origin; } catch { /* referer non absolu */ }
    }
    const response = await fetch(url, { method: 'GET', headers, redirect: 'follow', signal: ctrl.signal });
    const contentRange = response.headers.get('content-range');
    const totalFromRange = contentRange?.match(/\/(\d+)$/)?.[1];
    const contentLength = Number(totalFromRange || response.headers.get('content-length')) || null;
    // Un corps déjà ouvert doit être libéré : sinon la connexion reste active
    // jusqu'au timeout alors qu'on ne lit qu'un octet.
    try { await response.body?.cancel(); } catch { /* corps déjà consommé */ }
    return {
      ok: response.ok,
      status: response.status,
      contentType: response.headers.get('content-type'),
      contentLength,
      finalUrl: response.url,
      method: 'GET'
    };
  } catch (error) {
    return { ...head, error: String(error).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

// Les hôtes HLS répondent parfois en plusieurs secondes (5 à 6 s observés sur
// une playlist maître légère) : un délai trop court fait échouer la lecture
// pour une playlist parfaitement valide, puis le flux est classé « lecteur
// externe » au lieu d'être lu nativement.
const HLS_PLAYLIST_TIMEOUT_MS = 20000;

async function fetchHlsPlaylist(url, referer, timeout = HLS_PLAYLIST_TIMEOUT_MS) {
  const headers = { 'User-Agent': UA, Accept: '*/*' };
  try {
    headers.Referer = referer || `${new URL(url).origin}/`;
    headers.Origin = new URL(headers.Referer).origin;
  } catch { /* pas de referer exploitable */ }
  const response = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  return { ok: response.ok, status: response.status, url: response.url, text: await response.text() };
}

function parseDurations(playlistText) {
  return [...playlistText.matchAll(/#EXTINF:([0-9.]+)/g)]
    .map((m) => parseFloat(m[1]))
    .filter((n) => Number.isFinite(n));
}

function firstSegmentUrl(playlistText) {
  return playlistText.match(/^([^#\s][^\s]*)\s*$/m)?.[1] || null;
}

// Choisit la meilleure variante vidéo en préférant la piste audio française.
function pickVariant(masterText) {
  const songInfos = [...masterText.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n]+)/g)]
    .map((m) => ({ attrs: m[1], url: m[2].trim() }));
  if (!songInfos.length) return null;
  const frenchGroup = [...masterText.matchAll(/#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*/g)]
    .map((m) => m[0])
    .find((line) => /LANGUAGE="fr"/i.test(line) && /DEFAULT=YES/i.test(line))
    ?.match(/GROUP-ID="([^"]+)"/i)?.[1];
  const candidates = frenchGroup
    ? songInfos.filter((v) => new RegExp(`AUDIO="${frenchGroup}"`, 'i').test(v.attrs))
    : [];
  const pool = candidates.length ? candidates : songInfos;
  return pool
    .map((v) => ({ ...v, bandwidth: Number((v.attrs.match(/BANDWIDTH=(\d+)/i) || [])[1] || 0) }))
    .sort((a, b) => b.bandwidth - a.bandwidth)[0].url;
}

async function checkPlaylistMedia(playlistText, playlistUrl, referer, minHlsSeconds) {
  const segments = firstSegmentUrl(playlistText);
  if (!segments) return null;
  let segmentUrl;
  try { segmentUrl = new URL(segments, playlistUrl).href; } catch { return null; }
  const segmentProbe = await probeResource(segmentUrl, 4000, referer);
  if (!segmentProbe.ok) return { ok: false, reason: `HLS segment HTTP ${segmentProbe.status || 0}` };
  return { ok: true };
}

async function probeStream(url, referer, opts = {}) {
  const minHlsSeconds = Number.isFinite(opts.minHlsSeconds) ? Math.max(0, opts.minHlsSeconds) : MIN_HLS_SECONDS;
  const isHlsUrl = /\.m3u8(?:$|[?#])/i.test(String(url || ''));
  // Un .m3u8 cru n'était pas vérifié du tout : le probe lui prêtait un 200,
  // et Stremio tombait ensuite sur une page d'erreur servie avec l'extension
  // m3u8. On tente une vraie lecture avant de déclarer le flux jouable.
  const head = isHlsUrl
    ? await probeResource(url, 6000, referer)
    : await probeResource(url, 4000, referer);

  const contentType = (head.contentType || '').toLowerCase();
  const finalUrl = (head.finalUrl || url || '').toLowerCase();
  let streamType = null;
  if (contentType.includes('mpegurl') || finalUrl.includes('.m3u8')) streamType = 'hls';
  else if (contentType.includes('dash') || finalUrl.includes('.mpd')) streamType = 'dash';
  else if (contentType.includes('video/mp4') || contentType.includes('video/') || finalUrl.endsWith('.mp4')) streamType = 'mp4';

  // Une page HTML servie sur une URL média n'est pas un flux : c'est une page
  // d'erreur de l'hébergeur, et Stremio l'afficherait en erreur de lecture.
  if (contentType.includes('text/html')) {
    return { ...head, streamType: null, isTooSmall: false, compatible: false, reason: 'page d\'erreur HTML' };
  }

  if (streamType === 'mp4' && head.contentLength != null && head.contentLength < MIN_MP4_BYTES) {
    return { ...head, streamType, compatible: false, isTooSmall: true, reason: 'mp4 < 500KB' };
  }

  if (streamType === 'hls' && head.ok) {
    return probeHls(head, url, referer, minHlsSeconds);
  }

  return { ...head, streamType, isTooSmall: false, compatible: !!streamType && head.ok !== false };
}

async function probeHls(head, url, referer, minHlsSeconds) {
  let requestReferer = referer;
  try {
    if (!requestReferer && /vidzy\./i.test(new URL(url).hostname)) requestReferer = url;
  } catch { /* URL non exploitable */ }

  const playlistUrl = head.finalUrl || url;
  let master;
  try {
    master = await fetchHlsPlaylist(playlistUrl, requestReferer);
  } catch (error) {
    // Un hébergeur lent n'est pas un flux mort : l'URL reste proposée à
    // Stremio, qui saura réessayer lui-même. La rejeter ici transformait un
    // flux valide en simple « lecteur externe ».
    return { ...head, streamType: 'hls', isTooSmall: false, compatible: true, uncertain: true, reason: `HLS lent (${error.name || 'réseau'})` };
  }
  const text = master.text || '';
  if (!master.ok || !text.includes('#EXTM3U')) {
    return { ...head, streamType: 'hls', isTooSmall: false, compatible: false, reason: `HLS playlist HTTP ${master.status || 0}` };
  }

  try {
    const variant = pickVariant(text);
    if (variant) {
      let variantUrl = variant;
      try { variantUrl = new URL(variant, playlistUrl).href; } catch { /* relative */ }
      let body;
      try {
        body = await fetchHlsPlaylist(variantUrl, requestReferer);
      } catch (error) {
        return { ...head, streamType: 'hls', isTooSmall: false, compatible: true, uncertain: true, reason: `HLS variante lente (${error.name || 'réseau'})` };
      }
      if (!body.ok || !body.text?.includes('#EXTM3U')) {
        return { ...head, streamType: 'hls', isTooSmall: false, compatible: false, reason: `HLS variant playlist HTTP ${body.status || 0}` };
      }
      const durations = parseDurations(body.text);
      const total = durations.reduce((a, b) => a + b, 0);
      if (durations.length && total < minHlsSeconds) {
        return { ...head, streamType: 'hls', compatible: false, isTooSmall: true, durationSec: Math.round(total), reason: 'hls court' };
      }
      const media = await checkPlaylistMedia(body.text, body.url || variantUrl, requestReferer, minHlsSeconds);
      if (media && !media.ok && !/HTTP 0$/.test(media.reason || "")) {
        return { ...head, streamType: 'hls', isTooSmall: false, compatible: false, reason: media.reason };
      }
      return { ...head, streamType: 'hls', isTooSmall: false, compatible: true, variantUrl, reason: 'hls-master' };
    }

    const durations = parseDurations(text);
    const total = durations.reduce((a, b) => a + b, 0);
    if (durations.length && total < minHlsSeconds) {
      return { ...head, streamType: 'hls', compatible: false, isTooSmall: true, durationSec: Math.round(total), reason: 'hls court' };
    }
    const media = await checkPlaylistMedia(text, playlistUrl, requestReferer, minHlsSeconds);
    if (media && !media.ok && !/HTTP 0$/.test(media.reason || "")) {
      return { ...head, streamType: 'hls', isTooSmall: false, compatible: false, reason: media.reason };
    }
    // Playlist média : les URI doivent être absolues pour Stremio.
    const absolutePlaylist = text.replace(/^(?!#)([^\s]+)$/gm, (line) => {
      try { return new URL(line, playlistUrl).href; } catch { return line; }
    });
    return { ...head, streamType: 'hls', isTooSmall: false, compatible: true, variantUrl: absolutePlaylist, durationSec: Math.round(total) || null, reason: 'hls-media' };
  } catch (error) {
    return { ...head, streamType: 'hls', isTooSmall: false, compatible: false, reason: `HLS invalide (${error.name || 'erreur réseau'})` };
  }
}

module.exports = { probeStream, probeResource, fetchHlsPlaylist, MIN_MP4_BYTES, MIN_HLS_SECONDS, HLS_PLAYLIST_TIMEOUT_MS, OUTBOUND_UA: UA };
