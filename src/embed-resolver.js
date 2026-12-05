'use strict';

// Résolveur d'embeds réseau léger — inspiré de vidsrc-scraper / movie-web embed-resolver
// Prend une URL de page lecteur (.html) et retourne un lien vidéo brut (.mp4 / .m3u8)
// via requêtes HTTP directes uniquement, sans navigateur.
const { fetchText } = require('./http');
const { decodePackedVideo, extractDirectVideoUrl } = require('./utils/video-extract');
const log = require('./logger');

const DEFAULT_TIMEOUT = 5000;
const DEFAULT_MAX_DEPTH = 2;

async function resolveEmbed(targetUrl, opts = {}) {
  const timeout = opts.timeout || DEFAULT_TIMEOUT;
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const depth = opts.depth || 0;
  if (depth > maxDepth) return null;

  try {
    const r = await fetchText(targetUrl, {
      timeout,
      retries: 0,
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
        ...(opts.referer ? { Referer: opts.referer } : {})
      }
    });

    if (!r.ok || !r.text) return null;
    const html = r.text;

    // 1. Liens directs .mp4 / .m3u8 bruts dans le HTML
    const direct = extractDirectVideoUrl(html, r.url || targetUrl);
    if (direct) return { url: direct, streamType: direct.includes('.m3u8') ? 'hls' : 'mp4' };

    // 2. Décodage P.A.C.K.E.R. (obfuscation JS courante sur les embeds)
    const packed = decodePackedVideo(html, r.url || targetUrl);
    if (packed) return { url: packed, streamType: packed.includes('.m3u8') ? 'hls' : 'mp4' };

    // 3. Iframe / embed imbriqué -> résolution récursive bornée
    const iframeMatch = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
    if (iframeMatch) {
      try {
        const iframeUrl = new URL(iframeMatch[1], targetUrl).href;
        if (iframeUrl !== targetUrl) {
          return resolveEmbed(iframeUrl, { referer: targetUrl, timeout, maxDepth, depth: depth + 1 });
        }
      } catch { /* iframe illisible */ }
    }

    return null;
  } catch (e) {
    log.error('embed-resolver', 'resolve', String(e).slice(0, 200), { url: targetUrl });
    return null;
  }
}

module.exports = { resolveEmbed };
