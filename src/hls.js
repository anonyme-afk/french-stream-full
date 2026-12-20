'use strict';

// Réécriture de playlists HLS et signature des liens du relais.
// Aucune requête réseau ici : uniquement des transformations de texte.
const crypto = require('crypto');
const { addonBaseUrl } = require('./config');

// Hôtes média que le relais accepte de servir. Volontairement restreint :
// un relais ouvert sur Internet devient un proxy abusable en quelques heures.
const MEDIA_HOST_PATTERNS = [
  /^vidzy\.(?:cc|live|net|org)$/i,
  /^(?:[a-z]{1,2}\d{0,3}\.)?vidzy\.(?:cc|live|net|org)$/i,
  // fsvid passe par le même relais : ses playlists exigent aussi un Referer
  // que Stremio ne sait pas envoyer. Le relais reste borné à ces hôtes et
  // signe chaque URL.
  /^[a-z]{1,2}\d{0,3}\.fsvid\.lol$/i,
  /^fsvid\.lol$/i,
  // uqload aussi : ses playlists HLS (strm1.uqload.vc…) exigent le Referer de
  // la page du lecteur. Sans le relais, elles ne se lisent pas dans le lecteur
  // intégré de Stremio et retombent en lecteur externe.
  /^(?:[a-z0-9-]+\.)*uqload\.vc$/i
];

const REFERER_PATTERN = /^(?:[a-z0-9-]+\.)*(?:vidzy\.(?:cc|live|net|org)|fsvid\.lol|uqload\.vc|moviez\.ac)$/i;

function hostAllowed(hostname) {
  return MEDIA_HOST_PATTERNS.some((pattern) => pattern.test(hostname));
}

function safeMediaUrl(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return hostAllowed(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

function isVidzyReferer(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && REFERER_PATTERN.test(url.hostname);
  } catch {
    return false;
  }
}

function signatureKey() {
  return process.env.STREAM_PROXY_SECRET || addonBaseUrl();
}

function playlistSignature(url, referer) {
  const href = typeof url === 'string' ? url : url.href;
  return crypto.createHmac('sha256', signatureKey()).update(`${href}\n${referer}`).digest('hex');
}

function relayUrl(target, referer) {
  const gateway = new URL('/stream-hls', addonBaseUrl());
  gateway.searchParams.set('src', target.href);
  gateway.searchParams.set('referer', referer);
  gateway.searchParams.set('sig', playlistSignature(target, referer));
  return gateway.href;
}

// Réécrit les URI relatives ou absolues d'une playlist (variantes, pistes audio,
// clés, segments) vers le relais signé. Les URI d'hôtes non relayables sont au
// moins rendues absolues : sinon une ligne relative comme « seg1.ts » serait
// résolue par le lecteur contre l'URL du relais, donc au mauvais endroit.
function rewriteHlsPlaylist(playlist, playlistUrl, referer) {
  const base = typeof playlistUrl === 'string' ? playlistUrl : playlistUrl.href;
  const toRelay = (value) => {
    const trimmed = String(value).trim();
    if (!trimmed || /^(?:data|blob):/i.test(trimmed)) return value;
    let absolute;
    try { absolute = new URL(trimmed, base).href; } catch { return value; }
    const target = safeMediaUrl(absolute);
    return target ? relayUrl(target, referer) : absolute;
  };
  return String(playlist)
    .replace(/^(?!#)(\s*)(\S+)\s*$/gm, (all, indent, uri) => `${indent}${toRelay(uri)}`)
    .replace(/\bURI="([^"]+)"/g, (all, uri) => `URI="${toRelay(uri)}"`);
}

module.exports = { safeMediaUrl, playlistSignature, rewriteHlsPlaylist, isVidzyReferer, relayUrl };
