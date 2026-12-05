'use strict';

// Route du relais HLS, partagée par les deux points d'entrée.
// Le relais existe parce que Stremio ne peut pas envoyer de Referer Vidzy sur
// les segments : sans lui, les playlists protégées échouent en 403.
const { Readable } = require('stream');
const { safeMediaUrl, playlistSignature, rewriteHlsPlaylist, isVidzyReferer } = require('./hls');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

function refererOrigin(value) {
  try { return new URL(value).origin; } catch { return null; }
}

// Comparaison en temps constant : une comparaison naïve laisse fuiter la
// signature caractère par caractère par mesure de temps de réponse.
function signatureMatches(requested, expected) {
  if (typeof requested !== 'string' || requested.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= requested.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function handleStreamHls(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.sendStatus(405);

  const referer = String(req.query.referer || '');
  const upstreamUrl = safeMediaUrl(String(req.query.src || ''));
  const origin = refererOrigin(referer);
  if (!upstreamUrl || !isVidzyReferer(referer) || !origin) return res.sendStatus(400);

  if (!signatureMatches(String(req.query.sig || ''), playlistSignature(upstreamUrl, referer))) {
    return res.sendStatus(403);
  }

  const upstreamHeaders = { Referer: referer, Origin: origin, Accept: '*/*', 'User-Agent': UA };
  if (req.headers.range) upstreamHeaders.Range = req.headers.range;

  try {
    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers: upstreamHeaders,
      redirect: 'follow',
      signal: AbortSignal.timeout(req.method === 'HEAD' ? 6000 : 30000)
    });

    if (!upstream.ok) {
      res.set('Cache-Control', 'no-store');
      return res.sendStatus(upstream.status);
    }

    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist = /mpegurl/i.test(contentType) || /\.m3u8(?:$|\?)/i.test(upstreamUrl.href);

    res.set('Cache-Control', 'no-store');
    res.set('Access-Control-Allow-Origin', '*');

    if (isPlaylist) {
      const body = await upstream.text();
      if (!body.includes('#EXTM3U')) return res.sendStatus(415);
      res.type('application/vnd.apple.mpegurl');
      return req.method === 'HEAD' ? res.end() : res.send(rewriteHlsPlaylist(body, upstreamUrl, referer));
    }

    res.status(upstream.status);
    for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const value = upstream.headers.get(header);
      if (value) res.set(header, value);
    }
    res.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');

    if (req.method === 'HEAD' || !upstream.body) return res.end();
    const nodeStream = Readable.fromWeb(upstream.body);
    // Le lecteur ferme parfois la connexion en plein téléchargement : couper la
    // source évite de garder une connexion ouverte vers l'hébergeur.
    res.on('close', () => nodeStream.destroy());
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });
    nodeStream.pipe(res);
  } catch (error) {
    if (!res.headersSent) res.status(502).send('Relais média indisponible');
    else res.destroy(error);
  }
}

function mountStreamHls(app) {
  app.options('/stream-hls', (req, res) => {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type',
      'Access-Control-Max-Age': '600'
    });
    res.sendStatus(204);
  });
  app.all('/stream-hls', handleStreamHls);
}

module.exports = { mountStreamHls, handleStreamHls, signatureMatches };
