'use strict';

const crypto = require('crypto');

const HLS_ALLOWED_HOSTS = new Set(['vidzy.org']);

function safeMediaUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && (HLS_ALLOWED_HOSTS.has(host) || /^(?:u|v)\d+\.vidzy\.org$/.test(host)) ? url : null;
  } catch { return null; }
}

function playlistSignature(url, referer) {
  return crypto.createHmac('sha256', process.env.STREAM_PROXY_SECRET || process.env.BASE_URL || 'fsf-ephemeral-key')
    .update(`${url.href}\n${referer}`).digest('hex');
}

function rewriteHlsPlaylist(playlist, playlistUrl, referer) {
  const baseUrl = process.env.BASE_URL || 'https://french-stream-full.onrender.com';
  const toRelay = (value) => {
    let target;
    try { target = safeMediaUrl(new URL(value, playlistUrl).href); } catch { return value; }
    if (!target) return value;
    const sig = playlistSignature(target, referer);
    return new URL(`/stream-hls?src=${encodeURIComponent(target.href)}&referer=${encodeURIComponent(referer)}&sig=${sig}`, baseUrl).href;
  };
  return String(playlist)
    .replace(/^(?!#)([^\s]+)$/gm, line => toRelay(line))
    .replace(/\bURI="([^"]+)"/g, (all, uri) => `URI="${toRelay(uri)}"`);
}

function isVidzyReferer(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(?:^|\.)vidzy\.(?:cc|live|net|org)$/i.test(url.hostname);
  } catch { return false; }
}

module.exports = { safeMediaUrl, playlistSignature, rewriteHlsPlaylist, isVidzyReferer };
