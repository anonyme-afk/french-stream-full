'use strict';

// Extraction d'URLs vidéo et décodage P.A.C.K.E.R. — partagé entre
// stream-resolver.js et embed-resolver.js pour éviter la duplication.
const { unpack } = require('../stream-packer');

// Normalise les séquences d'échappement Unicode dans une chaîne HTML/JS
function normalizeEscapes(html) {
  return String(html || '')
    .replace(/&amp;/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\x2f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/\\u003a/gi, ':')
    .replace(/\\x3a/gi, ':');
}

const MEDIA_EXT = String.raw`\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?`;

const DIRECT_PATTERNS = [
  // (file|src|source|hls|url) = "..." ou : "..."
  new RegExp(String.raw`(?:file|src|source|hls|url)["']?\s*:?\s*["']([^"'\s<>]+?${MEDIA_EXT})`, 'i'),
  // source src="..." ou player.src = "..."
  new RegExp(String.raw`(?:source\s+src|player\.src)\s*[=(]\s*["']([^"'\s<>]+?${MEDIA_EXT})`, 'i'),
  // jwplayer setup
  new RegExp(String.raw`jwplayer\([^)]*\)\.setup\s*\(\s*\{[^}]*?(?:file|src)["']?\s*:\s*["']([^"']+)["']`, 'i'),
  new RegExp(String.raw`<source[^>]+src=["']([^"']+${MEDIA_EXT})["']`, 'i'),
  new RegExp(String.raw`<video[^>]+src=["']([^"']+${MEDIA_EXT})["']`, 'i'),
  // URL brute dans le HTML
  new RegExp(String.raw`(?:https?:)?//[^"'\s<>\\]+${MEDIA_EXT}`, 'i')
];

// JSON de type {"sources":[{"file":"...m3u8"}]} : les crochets contiennent des
// objets, donc [^\]]* ne suffit pas, d'où le motif non glouton borné.
const JSON_PATTERNS = [
  /"sources"\s*:\s*\[[\s\S]{0,2000}?"(?:file|url)"\s*:\s*"([^"]+\.m3u8[^"]*)"/i,
  /"video_url"\s*:\s*"([^"]+\.m3u8[^"]*)"/i
];

function absolutize(candidate, baseUrl) {
  if (!candidate) return null;
  let absolute;
  try {
    absolute = candidate.startsWith('//')
      ? `https:${candidate}`
      : new URL(candidate, baseUrl || 'http://localhost/').href;
  } catch {
    absolute = candidate.startsWith('//') ? `https:${candidate}` : candidate;
  }
  return /^https?:\/\//i.test(absolute) ? absolute : null;
}

// Extrait une URL vidéo directe (.mp4 / .m3u8) depuis du HTML
function extractDirectVideoUrl(html, baseUrl) {
  const normalized = normalizeEscapes(html);

  for (const pattern of DIRECT_PATTERNS) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const found = absolutize(match[1] || match[0], baseUrl);
    if (found) return found;
  }

  for (const pattern of JSON_PATTERNS) {
    const match = normalized.match(pattern);
    if (match && match[1]) {
      const found = absolutize(match[1], baseUrl);
      if (found) return found;
    }
  }

  return null;
}

// Décode l'obfuscation P.A.C.K.E.R. et extrait l'URL vidéo
function decodePackedVideo(html, baseUrl) {
  const pattern = /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*d\s*\)[\s\S]{0,30000}?return\s+p\s*\}\s*\([\s\S]{0,200000}?\)\s*\)/gi;
  for (const match of String(html || '').matchAll(pattern)) {
    const decoded = unpack(match[0]);
    const mediaUrl = decoded && extractDirectVideoUrl(decoded, baseUrl);
    if (mediaUrl) return mediaUrl;
  }
  return null;
}

module.exports = { extractDirectVideoUrl, decodePackedVideo, normalizeEscapes };
