'use strict';

// Résolution directe des flux vidéo depuis une URL de lecteur.
// Une seule requête par page : les décodeurs connus et l'extraction générique
// partagent la même réponse HTML (l'ancienne version retéléchargeait la page
// pour chaque branche).
const { fetchText, DEFAULT_UA } = require('./http');
const { decodePackedVideo, extractDirectVideoUrl } = require('./utils/video-extract');
const { unpack } = require('./stream-packer');

const SPECIFIC_HOSTS = /uqload\.|fsvid\.|vidzy\.|streamtape\.|voe\.|dood\.|filemoon\.|vidoza\.|netu\.|luluvid\.|vidhsareup\./i;

function decodeFsvid(html, hostname) {
  try {
    const m = html.match(/eval\(function\(p,a,c,k,e,d\)[\s\S]+?\.split\('\|'\)\)\)/);
    if (!m) return null;
    const unp = unpack(m[0]);
    if (!unp) return null;

    const mCalc = unp.match(/calc\(1in\s*\+\s*(\d+)px\)[\s\S]+?calc\(100%\s*-\s*(\d+)px\)/);
    if (!mCalc) return null;
    const inA = parseInt(mCalc[1], 10);
    const inB = parseInt(mCalc[2], 10);

    const mStr = unp.match(/return\/\^https?:[\s\S]+?\}\)\("([^"]+)"\)/);
    if (!mStr) return null;
    const s = mStr[1];

    const h = hostname || 'fsvid.lol';
    let H = 0;
    for (let j = 0; j < h.length; j++) H = (H + h.charCodeAt(j)) & 255;
    const BC = (96 + inA - inB) | 0;
    const b = Buffer.from(s, 'base64').toString('binary');
    const a = b.split('').reverse().join('');
    let r = '';
    for (let i = 0; i < a.length; i++) {
      const kk = (0x3d + i * 89 + H + BC) & 255;
      r += String.fromCharCode(a.charCodeAt(i) ^ kk);
    }
    return /^https?:/.test(r) ? r : null;
  } catch {
    return null;
  }
}

function decodeUqload(html, baseUrl, fallbackBase) {
  try {
    return decodePackedVideo(html, baseUrl, fallbackBase);
  } catch {
    return null;
  }
}

function hostnameOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return ''; }
}

function asResult(foundUrl) {
  if (!foundUrl) return null;
  return { url: foundUrl, streamType: foundUrl.includes('.m3u8') ? 'hls' : 'mp4' };
}

function decodePage(html, url) {
  const host = hostnameOf(url);
  // Les décodeurs reçoivent l'URL de la page : sans elle, un lecteur qui publie
  // « player.file = "/hls/x.m3u8" » (chemin relatif) était perdu.
  const base = url;
  const fallback = originOf(url);
  if (/uqload\./i.test(host)) {
    const found = decodeUqload(html, base, fallback);
    if (found) return asResult(found);
  }
  if (/fsvid\./i.test(host)) {
    const found = decodeFsvid(html, 'fsvid.lol') || decodeFsvid(html, host);
    if (found) return asResult(found);
  }
  if (/vidzy\./i.test(host)) {
    const found = decodeFsvid(html, host) || decodeFsvid(html, 'vidzy.cc') || decodeFsvid(html, 'vidzy.org');
    if (found) return asResult(found);
  }
  return asResult(decodePackedVideo(html, base, fallback) || extractDirectVideoUrl(html, base, fallback));
}

async function resolveMoviez(pageUrl, html) {
  try {
    const match = String(html || '').match(/window\.P2\s*=\s*(\{[^;]+\})/);
    if (!match) return null;
    let token = null;
    try { token = JSON.parse(match[1]).t; } catch { return null; }
    if (!token) return null;
    const origin = originOf(pageUrl);
    const response = await fetch(`${origin}/api/v2/stream`, {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Content-Type': 'application/json',
        Origin: origin,
        Referer: pageUrl
      },
      body: JSON.stringify({ t: token }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    return data && data.hls ? data.hls : null;
  } catch {
    return null;
  }
}

async function resolveVidara(pageUrl) {
  try {
    // Le filecode est le dernier segment de l'URL (/e/<code>), et l'API
    // POST /api/stream { filecode } renvoie le lien HLS du lecteur JW.
    const code = new URL(pageUrl).pathname.split('/').filter(Boolean).pop();
    if (!code) return null;
    const origin = originOf(pageUrl);
    const response = await fetch(`${origin}/api/stream`, {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Content-Type': 'application/json',
        Origin: origin,
        Referer: pageUrl
      },
      body: JSON.stringify({ filecode: code }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    return data && data.streaming_url ? data.streaming_url : null;
  } catch {
    return null;
  }
}

async function resolveDirectStream(url, pageReferer) {
  try {
    let referer = pageReferer || '';
    if (!referer) {
      try { referer = `${new URL(url).origin}/`; } catch { referer = ''; }
    }
    // 4,5 s suffisaient depuis une connection isolée, mais la construction des
    // flux interroge toutes les sources d'une fiche en parallèle : sous cette
    // charge, une page de lecteur (100 Ko) dépassait le délai et le flux
    // valide était remplacé par un lien de lecteur externe.
    // 6 s suffisent pour une page de lecteur saine (mesuré : Vidzy 2-4 s) ;
    // les serveurs morts ne coûtent alors que 6 s au lieu de 10, et le
    // cooldown par hôte évite de les re-contacter dans la même fiche.
    const opts = { headers: referer ? { Referer: referer } : {}, timeout: 6000, retries: 0 };

    // Un fichier média déjà direct n'a pas de page à décoder.
    if (/\.(?:mp4|m3u8)(?:$|[?#])/i.test(url)) return asResult(url);

    const page = await fetchText(url, opts);
    if (!page.ok || !page.text) return null;

    // Lecteur Moviez (api.moviez.ac) : la page porte un jeton `window.P2`,
    // et un POST /api/v2/stream { t } renvoie le lien HLS. Sans ce décodage,
    // ses sources tombaient en « lecteur externe » alors que le flux est direct.
    if (/moviez\.ac$/i.test(hostnameOf(url))) {
      const moviez = await resolveMoviez(url, page.text);
      if (moviez) return asResult(moviez);
    }

    // Lecteur Vidara (vidara.to) : lien JW Player chargé par API, le filecode
    // étant le dernier segment de l'URL. Sans ce décodage, ses sources
    // restaient en « lecteur externe ».
    if (/vidara\.(?:to|so)$/i.test(hostnameOf(url))) {
      const vidara = await resolveVidara(url);
      if (vidara) return asResult(vidara);
    }

    const decoded = decodePage(page.text, url);
    if (decoded) return decoded;

    // Hébergeurs connus : une page sans flux identifié signifie « lecteur
    // externe uniquement », inutile de la retélécharger.
    if (SPECIFIC_HOSTS.test(hostnameOf(url))) return null;
    return null;
  } catch {
    return null;
  }
}

module.exports = { resolveDirectStream, extractDirectVideoUrl, decodePackedVideo, decodeFsvid, decodeUqload };
