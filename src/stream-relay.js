'use strict';

// Route du relais HLS, partagée par les deux points d'entrée.
// Le relais existe parce que Stremio ne peut pas envoyer de Referer Vidzy sur
// les segments : sans lui, les playlists protégées échouent en 403.
const { Readable } = require('stream');
const { safeMediaUrl, playlistSignature, rewriteHlsPlaylist, isVidzyReferer } = require('./hls');

// Même User-Agent complet que http.js (voir stream-builder).
const UA = require('./http').DEFAULT_UA;

function refererOrigin(value) {
  try { return new URL(value).origin; } catch { return null; }
}

// Délai d'inactivité : il n'abandonne que si le flux cesse de produire des
// octets. Un gros fichier qui progresse peut donc durer des minutes, alors
// qu'une connexion figée est coupée au bout du délai.
class IdleTimeout {
  constructor(ms) {
    this.ms = ms;
    this.controller = new AbortController();
    this.timer = setTimeout(() => this.controller.abort(), ms);
  }

  get signal() { return this.controller.signal; }

  touch() {
    if (this.controller.signal.aborted) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.controller.abort(), this.ms);
  }

  clear() { clearTimeout(this.timer); }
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
    const isPlaylistRequest = /\.m3u8(?:$|\?)/i.test(upstreamUrl.href);

    // Un délai global couperait un téléchargement légitime : un fichier de 700 Mo
    // à 3 Mo/s prend plus de 3 minutes. Seules les playlists, petites et rapides,
    // gardent un délai court ; le transfert média est borné par un délai
    // d'inactivité, remis à zéro à chaque bloc reçu.
    const inactivity = new IdleTimeout(isPlaylistRequest ? 15000 : 30000);

    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers: upstreamHeaders,
      redirect: 'follow',
      signal: inactivity.signal
    });

    if (!upstream.ok) {
      inactivity.clear();
      res.set('Cache-Control', 'no-store');
      return res.sendStatus(upstream.status);
    }

    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist = /mpegurl/i.test(contentType) || isPlaylistRequest;

    res.set('Cache-Control', 'no-store');
    res.set('Access-Control-Allow-Origin', '*');

    if (isPlaylist) {
      const body = await upstream.text();
      inactivity.clear();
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

    if (req.method === 'HEAD' || !upstream.body) {
      inactivity.clear();
      return res.end();
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('data', () => inactivity.touch());
    // Le lecteur ferme parfois la connexion en plein téléchargement : couper la
    // source évite de garder une connexion ouverte vers l'hébergeur.
    res.on('close', () => nodeStream.destroy());
    nodeStream.on('end', () => inactivity.clear());
    nodeStream.on('error', () => {
      inactivity.clear();
      if (!res.headersSent) res.status(502);
      res.end();
    });
    nodeStream.pipe(res);
  } catch (error) {
    const aborted = error && (error.name === 'AbortError' || /aborted/i.test(String(error.message)));
    if (!res.headersSent) res.status(aborted ? 504 : 502).send('Relais média indisponible');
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

module.exports = { mountStreamHls, handleStreamHls, signatureMatches, OUTBOUND_UA: UA };
