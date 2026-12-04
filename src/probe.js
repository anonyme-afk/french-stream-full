'use strict';
// Probe video avance : type reel + taille + playlist HLS analysee (duree).
// Jette les dummy streams (18-20s, mp4 < 500KB, HLS < 120s).
const { headCheck, fetchText } = require('./http');

const MIN_MP4_BYTES = 500_000;
const MIN_HLS_SECONDS = 120;

async function probeResource(url, timeout, referer) {
  const head = await headCheck(url, timeout, referer);
  if (head.ok) return head;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout || 4000);
  try {
    const headers = {
      'User-Agent': 'Mozilla/5.0',
      Range: 'bytes=0-0',
      ...(referer ? { Referer: referer } : {})
    };
    try { if (referer) headers.Origin = new URL(referer).origin; } catch {}
    const response = await fetch(url, { method: 'GET', headers, redirect: 'follow', signal: ctrl.signal });
    const contentRange = response.headers.get('content-range');
    const totalFromRange = contentRange?.match(/\/(\d+)$/)?.[1];
    const result = {
      ok: response.ok,
      status: response.status,
      contentType: response.headers.get('content-type'),
      contentLength: Number(totalFromRange || response.headers.get('content-length')) || null,
      finalUrl: response.url,
      method: 'GET'
    };
    try { await response.body?.cancel(); } catch {}
    return result;
  } catch (error) {
    return { ...head, error: String(error).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHlsPlaylist(url, referer, timeout = 5000) {
  const headers = { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' };
  try {
    headers.Referer = referer || `${new URL(url).origin}/`;
    headers.Origin = new URL(headers.Referer).origin;
  } catch {}
  const response = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  return { ok: response.ok, status: response.status, url: response.url, text: await response.text() };
}

async function probeStream(url, referer, opts = {}) {
  const minHlsSeconds = Number.isFinite(opts.minHlsSeconds) ? Math.max(0, opts.minHlsSeconds) : MIN_HLS_SECONDS;
  const isHlsUrl = /\.m3u8(?:$|[?#])/i.test(String(url || ''));
  const h = isHlsUrl
    ? { ok: true, status: 200, contentType: 'application/vnd.apple.mpegurl', contentLength: null, finalUrl: url }
    : await probeResource(url, 4000, referer);
  const ct = (h.contentType || '').toLowerCase();
  const u = (h.finalUrl || url).toLowerCase();
  let streamType = null;
  if (ct.includes('mpegurl') || u.includes('.m3u8')) streamType = 'hls';
  else if (ct.includes('dash') || u.includes('.mpd')) streamType = 'dash';
  else if (ct.includes('video/mp4') || ct.includes('video/') || u.endsWith('.mp4')) streamType = 'mp4';
  else if (u.includes('.m3u8')) streamType = 'hls';
  else if (u.includes('.mpd')) streamType = 'dash';

  if (streamType === 'mp4' && h.contentLength != null && h.contentLength < MIN_MP4_BYTES) {
    return { ...h, streamType, compatible: false, isTooSmall: true, reason: 'mp4 < 500KB' };
  }
  if (streamType === 'hls' && h.ok) {
    try {
      let requestReferer = referer;
      try { if (!requestReferer && /vidzy\./i.test(new URL(url).hostname)) requestReferer = url; } catch {}
      let res;
      try { res = await fetchHlsPlaylist(h.finalUrl || url, requestReferer, 5000); }
      catch (error) {
        return { ...h, streamType, compatible: false, reason: `HLS playlist inaccessible (${error.name || 'erreur réseau'})` };
      }
      const txt = res.text || '';
      if (!res.ok || !txt.includes('#EXTM3U')) {
        return { ...h, streamType, compatible: false, reason: `HLS playlist HTTP ${res.status || 0}` };
      }
      {
        const variants = [...txt.matchAll(/#EXT-X-STREAM-INF[^\n]*\n([^\n]+)/g)].map(m => m[1].trim());
        if (variants.length) {
          const playlists = [...txt.matchAll(/#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*/g)].map(m => m[0]);
          const audioVariants = [...txt.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n]+)/g)].map(m => ({ attrs: m[1], url: m[2].trim() }));
          // Prefer the French audio rendition, then the best available video variant.
          const frenchGroup = playlists.find(line => /LANGUAGE="fr"/i.test(line) && /DEFAULT=YES/i.test(line))?.match(/GROUP-ID="([^"]+)"/i)?.[1];
          const candidates = frenchGroup ? audioVariants.filter(v => new RegExp(`AUDIO="${frenchGroup}"`, 'i').test(v.attrs)) : audioVariants;
          const chosen = candidates.sort((a, b) => Number((b.attrs.match(/BANDWIDTH=(\d+)/i) || [])[1] || 0) - Number((a.attrs.match(/BANDWIDTH=(\d+)/i) || [])[1] || 0))[0] || audioVariants[0];
          let best = chosen.url;
          try { best = new URL(best, h.finalUrl || url).href; } catch {}
          let variantBody;
          try { variantBody = await fetchHlsPlaylist(best, requestReferer, 5000); }
          catch (error) { return { ...h, streamType, compatible: false, reason: `HLS variant inaccessible (${error.name || 'erreur réseau'})` }; }
          if (!variantBody.ok || !variantBody.text?.includes('#EXTM3U')) {
            return { ...h, streamType, compatible: false, reason: `HLS variant playlist HTTP ${variantBody.status || 0}` };
          }
          const variantDurations = [...variantBody.text.matchAll(/#EXTINF:([0-9.]+)/g)].map(m => parseFloat(m[1]));
          const variantDuration = variantDurations.reduce((a, b) => a + b, 0);
          if (variantDurations.length && variantDuration < minHlsSeconds) {
            return { ...h, streamType, compatible: false, isTooSmall: true, durationSec: Math.round(variantDuration), reason: 'hls court' };
          }
          const segment = variantBody.text?.match(/^([^#\s][^\s]*)\s*$/m)?.[1];
          if (segment) {
            let segmentUrl;
            try { segmentUrl = new URL(segment, variantBody.url || best).href; } catch { segmentUrl = null; }
            if (segmentUrl) {
              const segmentProbe = await probeResource(segmentUrl, 4000, requestReferer);
              if (!segmentProbe.ok) return { ...h, streamType, compatible: false, reason: `HLS segment HTTP ${segmentProbe.status || 0}` };
            }
          }
          return { ...h, streamType, compatible: true, variantUrl: best, reason: 'hls-master' };
        }
        const durations = [...txt.matchAll(/#EXTINF:([0-9.]+)/g)].map(m => parseFloat(m[1]));
        const total = durations.reduce((a, b) => a + b, 0);
        if (durations.length && total < minHlsSeconds) {
          return { ...h, streamType, compatible: false, isTooSmall: true, durationSec: Math.round(total), reason: 'hls court' };
        }
        const segment = txt.match(/^([^#\s][^\s]*)\s*$/m)?.[1];
        if (segment) {
          let segmentUrl;
          try { segmentUrl = new URL(segment, h.finalUrl || url).href; } catch { segmentUrl = null; }
          if (segmentUrl) {
            const segmentProbe = await probeResource(segmentUrl, 4000, requestReferer);
            if (!segmentProbe.ok) return { ...h, streamType, compatible: false, reason: `HLS segment HTTP ${segmentProbe.status || 0}` };
          }
        }
        const absolutePlaylist = txt.replace(/^(?!#)([^\s]+)$/gm, (line) => {
          try { return new URL(line, h.finalUrl || url).href; } catch { return line; }
        });
        return { ...h, streamType, compatible: true, variantUrl: absolutePlaylist, durationSec: Math.round(total) || null, reason: 'hls-media' };
      }
    } catch (error) {
      return { ...h, streamType, compatible: false, reason: `HLS invalide (${error.name || 'erreur réseau'})` };
    }
  }
  return { ...h, streamType, compatible: !!streamType && h.ok !== false };
}

module.exports = { probeStream, probeResource, fetchHlsPlaylist, MIN_MP4_BYTES, MIN_HLS_SECONDS };
