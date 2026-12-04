'use strict';

// Résolution directe des flux vidéo depuis une URL de lecteur.
// Décode les obfuscations connues (P.A.C.K.E.R., fsvid, uqload, vidzy) et
// extrait les liens .mp4/.m3u8 bruts par requêtes HTTP directes.
const { fetchText } = require('./http');
const { decodePackedVideo, extractDirectVideoUrl } = require('./utils/video-extract');
const { unpack } = require('./stream-packer');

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

function decodeUqload(html) {
  try {
    return decodePackedVideo(html);
  } catch {
    return null;
  }
}

async function resolveDirectStream(url, pageReferer) {
  try {
    let referer = pageReferer || '';
    if (!referer) {
      try { referer = `${new URL(url).origin}/`; } catch {}
    }
    const opts = { headers: referer ? { Referer: referer } : {}, timeout: 4500, retries: 1 };

    // Uqload – décodeur spécifique
    if (/uqload\./i.test(url)) {
      const r = await fetchText(url, opts);
      if (r.ok && r.text) {
        const u = decodeUqload(r.text) || extractDirectVideoUrl(r.text);
        if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
      }
    }

    // Fsvid – décodeur spécifique
    if (/fsvid\./i.test(url)) {
      const r = await fetchText(url, opts);
      if (r.ok && r.text) {
        const u = decodeFsvid(r.text, 'fsvid.lol') || extractDirectVideoUrl(r.text);
        if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
      }
    }

    // Vidzy – décodeur spécifique
    if (/vidzy\./i.test(url)) {
      const r = await fetchText(url, opts);
      if (r.ok && r.text) {
        const u = decodeFsvid(r.text, 'vidzy.cc') || decodeFsvid(r.text, 'vidzy.org') || extractDirectVideoUrl(r.text);
        if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
      }
    }

    // Streamtape – extraction directe + packed video
    if (/streamtape\./i.test(url)) {
      const r = await fetchText(url, opts);
      if (r.ok && r.text) {
        const u = decodePackedVideo(r.text) || extractDirectVideoUrl(r.text);
        if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
      }
    }

    // Voe – extraction directe + packed video
    if (/voe\./i.test(url)) {
      const r = await fetchText(url, opts);
      if (r.ok && r.text) {
        const u = decodePackedVideo(r.text) || extractDirectVideoUrl(r.text);
        if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
      }
    }

    // Doodstream – extraction directe + packed video
    if (/dood\./i.test(url)) {
      const r = await fetchText(url, opts);
      if (r.ok && r.text) {
        const u = decodePackedVideo(r.text) || extractDirectVideoUrl(r.text);
        if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
      }
    }

    // Generic : si on n'a pas de decoder spécifique, on tente l'extraction directe
    if (/filemoon\.|vidoza\.|netu\.|luluvid\.|vidhsareup\./i.test(url)) {
      const r = await fetchText(url, opts);
      if (r.ok && r.text) {
        const u = decodePackedVideo(r.text) || extractDirectVideoUrl(r.text);
        if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
      }
    }

    // Dernier recours : extraction générique sur toute page HTML
    const r = await fetchText(url, opts);
    if (r.ok && r.text) {
      const u = decodePackedVideo(r.text) || extractDirectVideoUrl(r.text);
      if (u) return { url: u, streamType: u.includes('.m3u8') ? 'hls' : 'mp4' };
    }

    return null;
  } catch {
    return null;
  }
}

module.exports = { resolveDirectStream, extractDirectVideoUrl, decodePackedVideo, decodeFsvid, decodeUqload };