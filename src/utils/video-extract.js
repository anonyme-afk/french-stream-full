'use strict';

// Extraction d'URLs vidéo et décodage P.A.C.K.E.R. — partagé entre
// stream-resolver.js et embed-resolver.js pour éviter la duplication.
const { unpack } = require('../stream-packer');

function readJsString(input, start) {
  const quote = input[start];
  if (quote !== '"' && quote !== "'") return null;
  let value = '';
  for (let i = start + 1; i < input.length; i++) {
    const ch = input[i];
    if (ch === quote) return { value, end: i + 1 };
    if (ch !== '\\') { value += ch; continue; }
    const next = input[++i];
    if (next == null) return null;
    if (next === 'x' && /^[\da-f]{2}$/i.test(input.slice(i + 1, i + 3))) {
      value += String.fromCharCode(parseInt(input.slice(i + 1, i + 3), 16)); i += 2; continue;
    }
    if (next === 'u' && /^[\da-f]{4}$/i.test(input.slice(i + 1, i + 5))) {
      value += String.fromCharCode(parseInt(input.slice(i + 1, i + 5), 16)); i += 4; continue;
    }
    const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
    if (next === '\n') continue;
    if (next === '\r') { if (input[i + 1] === '\n') i++; continue; }
    value += Object.prototype.hasOwnProperty.call(escapes, next) ? escapes[next] : next;
  }
  return null;
}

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

// Extrait une URL vidéo directe (.mp4 / .m3u8) depuis du HTML
function extractDirectVideoUrl(html, baseUrl) {
  const normalized = normalizeEscapes(html);
  const patterns = [
    // (file|src|source|hls|url) = "..." or : "..."
    /(?:file|src|source|hls|url)[\"\']?\s*:?\s*[\"']([^\"'\s<>]+?\.(?:m3u8|mp4)(?:[?][^\"'\s<>]*)?)/i,
    // source src="..." or player.src = "..."
    /(?:source\s+src|player\.src)\s*[=(]\s*[\"']([^\"'\s<>]+?\.(?:m3u8|mp4)(?:[?][^\"'\s<>]*)?)/i,
    // jwplayer setup
    /jwplayer\([^)]*\)\.setup\s*\(\s*\{[^}]*?(?:file|src)[\"\']?\s*:\s*[\"']([^\"']+)[\"']/i,
    // <source src="...">
    /<source[^>]+src=[\"']([^\"']+\.(?:m3u8|mp4))[\"']/i,
    // <video src="...">
    /<video[^>]+src=[\"']([^\"']+\.(?:m3u8|mp4))[\"']/i,
    // URL brute dans le HTML
    /(?:https?:)?\/\/[^\"'\s<>\\]+\.(?:m3u8|mp4)(?:[?][^\"'\s<>\\]*)?/i
  ];

  for (const p of patterns) {
    const m = normalized.match(p);
    const candidate = m && (m[1] || m[0]);
    if (candidate) {
      let absolute;
      try {
        absolute = candidate.startsWith('//') ? `https:${candidate}` : new URL(candidate, baseUrl || 'http://localhost/').href;
      } catch { absolute = candidate.startsWith('//') ? `https:${candidate}` : candidate; }
      if (/^https?:\/\//i.test(absolute)) return absolute;
    }
  }

  // Patterns JSON courants
  const jsonPatterns = [
    /"sources":\s*\[.*?"url":\s*"([^"]+\.m3u8[^"]*)"/s,
    /"video_url":\s*"([^"]+\.m3u8[^"]*)"/i,
  ];
  for (const p of jsonPatterns) {
    const m = normalized.match(p);
    if (m && m[1]) return m[1];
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
