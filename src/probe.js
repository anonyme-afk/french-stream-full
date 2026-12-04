'use strict';
// Probe video avance : type reel + taille + playlist HLS analysee (duree).
// Jette les dummy streams (18-20s, mp4 < 500KB, HLS < 120s).
const { headCheck, fetchText } = require('./http');

const MIN_MP4_BYTES = 500_000;
const MIN_HLS_SECONDS = 120;

async function probeStream(url, referer) {
  const h = await headCheck(url, 4000, referer);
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
      try { if (/vidzy\./i.test(new URL(url).hostname)) requestReferer = url; } catch {}
      const requestOrigin = (() => { try { return requestReferer ? new URL(requestReferer).origin : undefined; } catch { return undefined; } })();
      const res = await fetchText(h.finalUrl || url, {
        timeout: 5000,
        retries: 0,
        headers: {
          'User-Agent': 'Mozilla/5.0',
          ...(requestReferer ? { Referer: requestReferer } : {}),
          ...(requestOrigin ? { Origin: requestOrigin } : {})
        }
      });
      const txt = res.text || '';
      if (txt && txt.includes('#EXTM3U')) {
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
          const variantProbe = await headCheck(best, 4000, requestReferer);
          if (!variantProbe.ok) return { ...h, streamType, compatible: false, reason: `HLS variant HTTP ${variantProbe.status || 0}` };
          const variantBody = await fetchText(best, { timeout: 5000, retries: 0, headers: { Referer: requestReferer, Origin: requestOrigin } });
          const segment = variantBody.text?.match(/^([^#\s][^\s]*)\s*$/m)?.[1];
          if (segment) {
            let segmentUrl;
            try { segmentUrl = new URL(segment, variantBody.url || best).href; } catch { segmentUrl = null; }
            if (segmentUrl) {
              const segmentProbe = await headCheck(segmentUrl, 4000, requestReferer);
              if (!segmentProbe.ok) return { ...h, streamType, compatible: false, reason: `HLS segment HTTP ${segmentProbe.status || 0}` };
            }
          }
          return { ...h, streamType, compatible: true, variantUrl: best, reason: 'hls-master' };
        }
        const durations = [...txt.matchAll(/#EXTINF:([0-9.]+)/g)].map(m => parseFloat(m[1]));
        const total = durations.reduce((a, b) => a + b, 0);
        if (durations.length && total < MIN_HLS_SECONDS) {
          return { ...h, streamType, compatible: false, isTooSmall: true, durationSec: Math.round(total), reason: 'hls court' };
        }
        const segment = txt.match(/^([^#\s][^\s]*)\s*$/m)?.[1];
        if (segment) {
          let segmentUrl;
          try { segmentUrl = new URL(segment, h.finalUrl || url).href; } catch { segmentUrl = null; }
          if (segmentUrl) {
            const segmentProbe = await headCheck(segmentUrl, 4000, requestReferer);
            if (!segmentProbe.ok) return { ...h, streamType, compatible: false, reason: `HLS segment HTTP ${segmentProbe.status || 0}` };
          }
        }
        const absolutePlaylist = txt.replace(/^(?!#)([^\s]+)$/gm, (line) => {
          try { return new URL(line, h.finalUrl || url).href; } catch { return line; }
        });
        return { ...h, streamType, compatible: true, variantUrl: absolutePlaylist, durationSec: Math.round(total) || null, reason: 'hls-media' };
      }
    } catch {}
  }
  return { ...h, streamType, compatible: !!streamType && h.ok !== false };
}

module.exports = { probeStream, MIN_MP4_BYTES, MIN_HLS_SECONDS };
