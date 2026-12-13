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

// Extension média acceptée, suivie d'une éventuelle chaîne de requête.
const MEDIA_EXT = String.raw`\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?`;
// Chemin relatif possible à la racine (« /hls/… »), sur le même hôte (« media/… »)
// ou absolu. Sans cette souplesse, un lecteur qui publie « player.file = "/hls/x.m3u8" »
// n'était jamais reconnu, alors que la majorité des embeds ne donnent pas d'URL absolue.
const MEDIA_PATH = String.raw`((?:https?:)?\/\/[^"'\s<>]+?${MEDIA_EXT}|\/[^"'\s<>]+?${MEDIA_EXT}|(?!\/)[^"'\s<>]+?${MEDIA_EXT})`;

// Clés de configuration d'un lecteur, sous forme « clé: "valeur" » ou « clé = "valeur" ».
// La frontière de mot est indispensable : sans elle, une simple variable dont le
// nom finit par « hls » (`_fsvHls`, très répandu chez Vidzy) passait pour la clé
// `hls`. L'extracteur ramenait alors le trailer publié avant le lecteur, un
// extrait de quelques secondes que le filtre « HLS court » jetait ensuite : le
// film se retrouvait sans aucun flux alors que le vrai lecteur était sur la page.
const KEYED_PATTERNS = [
  new RegExp(String.raw`\b(?:file|source|hls|src|url|video_url|playlist)["']?\s*[:=]\s*["']${MEDIA_PATH}`, 'i'),
  new RegExp(String.raw`(?:source\s+src|player\.src|jwplayer\([^)]*\)\.setup\s*\(\s*\{[^}]*?(?:file|src))["']?\s*[:=(]\s*["']${MEDIA_PATH}`, 'i')
];

const TAG_PATTERNS = [
  new RegExp(String.raw`<source[^>]+src=["']${MEDIA_PATH}["']`, 'i'),
  new RegExp(String.raw`<video[^>]+src=["']${MEDIA_PATH}["']`, 'i'),
  new RegExp(String.raw`<iframe[^>]+src=["']${MEDIA_PATH}["']`, 'i')
];

// URL brute, y compris relative à la racine.
const RAW_PATTERN = new RegExp(String.raw`(?:https?:)?\/\/[^"'\s<>\\]+${MEDIA_EXT}|\/[^"'\s<>\\]+${MEDIA_EXT}`, 'i');

// JSON de type {"sources":[{"file":"...m3u8"}]} : les crochets contiennent des
// objets, donc [^\]]* ne suffit pas, d'où le motif non glouton borné.
const JSON_PATTERNS = [
  /"sources"\s*:\s*\[[\s\S]{0,2000}?"(?:file|url)"\s*:\s*"([^"]+\.m3u8[^"]*)"/i,
  /"video_url"\s*:\s*"([^"]+\.m3u8[^"]*)"/i
];

/**
 * Rend une URL candidate absolue.
 * @param {string} candidate URL trouvée dans la page
 * @param {string} baseUrl URL de la page d'origine (indispensable aux chemins relatifs)
 * @param {string} fallbackBase hôte implicite du site quand la page n'est pas connue
 */
function absolutize(candidate, baseUrl, fallbackBase) {
  if (!candidate) return null;
  const raw = String(candidate).trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//')) return `https:${raw}`;
  const base = baseUrl || fallbackBase;
  if (!base) return null;
  try {
    const resolved = new URL(raw, base).href;
    return /^https?:\/\//i.test(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/**
 * Extrait une URL vidéo directe (.mp4 / .m3u8) depuis du HTML.
 * @param {string} html page du lecteur (déjà décompressée par fetchText)
 * @param {string} [baseUrl] URL de la page, pour résoudre les chemins relatifs
 * @param {string} [fallbackBase] origine du site si `baseUrl` manque
 */
function extractDirectVideoUrl(html, baseUrl, fallbackBase) {
  const normalized = normalizeEscapes(html);

  for (const pattern of KEYED_PATTERNS) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const found = absolutize(match[1], baseUrl, fallbackBase);
    if (found) return found;
  }

  for (const pattern of TAG_PATTERNS) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const found = absolutize(match[1], baseUrl, fallbackBase);
    if (found) return found;
  }

  for (const pattern of JSON_PATTERNS) {
    const match = normalized.match(pattern);
    if (!match) continue;
    const found = absolutize(match[1], baseUrl, fallbackBase);
    if (found) return found;
  }

  const raw = normalized.match(RAW_PATTERN);
  if (raw) {
    const found = absolutize(raw[0], baseUrl, fallbackBase);
    if (found) return found;
  }

  return null;
}

// Index de la parenthèse fermante correspondant à celle ouverte en `openIdx`,
// en ignorant le contenu des chaînes : le bloc P.A.C.K.E.R. embarque du HTML et
// du JS entre quotes, avec des « ) » et des « } » dedans. Une expression
// régulière non gloutonne s'arrêtait au premier « )) » venu, donc au milieu de
// la charge utile : `unpack` recevait un bloc tronqué et ne décodait rien.
function matchClosingParen(text, openIdx) {
  let depth = 0;
  let quote = null;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return null;
}

// Tous les appels `eval(function(p,a,c,k,e,d){…}(…)` complets de la page.
function packedBlocks(html) {
  const text = String(html || '');
  const blocks = [];
  const opener = /eval\s*\(/g;
  let match;
  while ((match = opener.exec(text))) {
    const openIdx = match.index + match[0].length - 1;
    const end = matchClosingParen(text, openIdx);
    if (end == null) continue;
    const call = text.slice(match.index, end + 1);
    if (/function\s*\([^)]*\)\s*\{[\s\S]*return\s+[A-Za-z_$][\w$]*\s*\}/.test(call)) blocks.push(call);
    opener.lastIndex = end;
  }
  return blocks;
}

// Décode l'obfuscation P.A.C.K.E.R. et extrait l'URL vidéo.
// Aucune borne de longueur sur le bloc : les pages réelles dépassent souvent
// 200 Ko, et une borne coupait le bloc au milieu de la chaîne encodée (donc
// l'URL devenait introuvable). `unpack` s'arrête seul sur un format inattendu.
function decodePackedVideo(html, baseUrl, fallbackBase) {
  for (const block of packedBlocks(html)) {
    const decoded = unpack(block);
    const mediaUrl = decoded && extractDirectVideoUrl(decoded, baseUrl, fallbackBase);
    if (mediaUrl) return mediaUrl;
  }
  return null;
}

module.exports = { extractDirectVideoUrl, decodePackedVideo, normalizeEscapes, packedBlocks };
