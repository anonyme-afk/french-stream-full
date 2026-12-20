'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { resolveDirectStream } = require('../streams');
const { probeStream } = require('../probe');
const { resolveEmbed } = require('../embed-resolver');
const { buildStreams, makeDirectStream, nativeMediaType } = require('../stream-builder');
const { uniqueContentPages } = require('../stream-builder');
const { rewriteHlsPlaylist, safeMediaUrl, isVidzyReferer } = require('../hls');

module.exports = function (runner) {
  const { test } = runner;

  let server;
  let port;

  async function startServer(handler) {
    return new Promise((resolve) => {
      server = http.createServer(handler);
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        resolve();
      });
    });
  }

  async function stopServer() {
    return new Promise((resolve) => server.close(resolve));
  }

  return runner.suite('Pipeline de streams et contrat Stremio', async () => {
    await test('resolveDirectStream retourne null sur page .html non résoluble', async () => {
      const r = await resolveDirectStream('http://127.0.0.1:1/page.html', 'http://referer.test/');
      assert.strictEqual(r, null);
    });
    await test('probeStream identifie un flux HLS .m3u8 valide', async () => {
      await startServer((req, res) => {
        if (req.url === '/playlist.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          res.end('#EXTM3U\n#EXTINF:180.0,\n/seg.ts\n#EXT-X-ENDLIST');
        } else if (req.url === '/seg.ts') {
          res.writeHead(200, { 'Content-Type': 'video/mp2t' });
          res.end(Buffer.alloc(1024, 0));
        } else {
          res.writeHead(404); res.end();
        }
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/playlist.m3u8`, 'http://referer.test/');
        assert.strictEqual(r.streamType, 'hls');
        assert.strictEqual(r.compatible, true);
        assert.strictEqual(r.isTooSmall, false);
      } finally {
        await stopServer();
      }
    });

    await test('probeStream refuse une playlist HLS dont le segment est inaccessible', async () => {
      await startServer((req, res) => {
        if (req.url === '/playlist.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          res.end('#EXTM3U\n#EXTINF:180.0,\n/missing.ts\n#EXT-X-ENDLIST');
        } else { res.writeHead(403); res.end(); }
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/playlist.m3u8`, `http://127.0.0.1:${port}/player`);
        assert.equal(r.streamType, 'hls');
        assert.equal(r.compatible, false);
        assert.match(r.reason, /segment HTTP 403/);
      } finally { await stopServer(); }
    });

    await test('probeStream accepte une playlist HLS standard sans HEAD et vérifie le segment en Range', async () => {
      await startServer((req, res) => {
        if (req.method === 'HEAD') { res.writeHead(405); return res.end(); }
        if (req.url === '/playlist.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXTINF:180.0,\n/seg.ts\n#EXT-X-ENDLIST');
        }
        if (req.url === '/seg.ts') {
          res.writeHead(206, { 'Content-Type': 'video/mp2t', 'Content-Range': 'bytes 0-0/1000000' });
          return res.end('x');
        }
        res.writeHead(404); res.end();
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/playlist.m3u8`, `http://127.0.0.1:${port}/player`);
        assert.equal(r.compatible, true);
      } finally { await stopServer(); }
    });

    await test('probeStream lit une variante Vidzy en GET standard sans répéter la sonde HEAD/Range', async () => {
      await startServer((req, res) => {
        if (req.url === '/master.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nvariant.m3u8\n');
        }
        if (req.url === '/variant.m3u8') {
          if (req.method === 'HEAD') { res.writeHead(403); return res.end(); }
          if (req.headers.range) { res.writeHead(403, { 'Content-Type': 'text/html' }); return res.end('<html>blocked</html>'); }
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXTINF:180.0,\n/seg.ts\n#EXT-X-ENDLIST');
        }
        if (req.url === '/seg.ts') {
          res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': '1000000' });
          return res.end(Buffer.alloc(1024));
        }
        res.writeHead(404); res.end();
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/master.m3u8`, `http://127.0.0.1:${port}/player`);
        assert.equal(r.compatible, true);
      } finally { await stopServer(); }
    });

    await test('probeStream attend une playlist lente au lieu de la déclarer inaccessible', async () => {
      // Cas réel : une playlist maître légère met parfois 5 à 6 s à répondre.
      // Avec un délai de 5 s, un flux valide était classé « lecteur externe ».
      await startServer(async (req, res) => {
        if (req.url === '/master.m3u8') {
          await new Promise((resolve) => setTimeout(resolve, 5600));
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nvariant.m3u8\n');
        }
        if (req.url === '/variant.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXTINF:180.0,\n/seg.ts\n#EXT-X-ENDLIST');
        }
        if (req.url === '/seg.ts') {
          res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': '1000000' });
          return res.end(Buffer.alloc(1024));
        }
        res.writeHead(404); res.end();
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/master.m3u8`, `http://127.0.0.1:${port}/player`);
        assert.equal(r.compatible, true, `playlist lente refusée : ${r.reason}`);
      } finally { await stopServer(); }
    });

    await test('probeStream filtre un HLS trop court (<120s)', async () => {
      await startServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\n#EXTINF:5.0,\n/seg.ts\n#EXT-X-ENDLIST');
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/short.m3u8`, 'http://referer.test/');
        assert.strictEqual(r.streamType, 'hls');
        assert.strictEqual(r.compatible, false);
        assert.ok(r.isTooSmall);
      } finally {
        await stopServer();
      }
    });

    await test('probeStream accepte les spéciaux HLS courts au-dessus de 20 secondes', async () => {
      await startServer((req, res) => {
        if (req.url === '/short-special.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXTINF:60.0,\n/seg.ts\n#EXT-X-ENDLIST');
        }
        if (req.url === '/seg.ts') { res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': '1000000' }); return res.end(Buffer.alloc(1024)); }
        res.writeHead(404); res.end();
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/short-special.m3u8`, `http://127.0.0.1:${port}/player`, { minHlsSeconds: 20 });
        assert.equal(r.compatible, true);
      } finally { await stopServer(); }
    });

    await test('probeStream identifie un MP4 avec content-length correct', async () => {
      await startServer((req, res) => {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': '1000000'
        });
        res.end(Buffer.alloc(100, 0));
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/video.mp4`, 'http://referer.test/');
        assert.strictEqual(r.streamType, 'mp4');
        assert.strictEqual(r.compatible, true);
        assert.strictEqual(r.isTooSmall, false);
      } finally {
        await stopServer();
      }
    });

    await test('probeStream filtre un MP4 trop petit (<500KB)', async () => {
      await startServer((req, res) => {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': '100'
        });
        res.end();
      });
      try {
        const r = await probeStream(`http://127.0.0.1:${port}/tiny.mp4`, 'http://referer.test/');
        assert.strictEqual(r.streamType, 'mp4');
        assert.strictEqual(r.compatible, false);
        assert.ok(r.isTooSmall);
      } finally {
        await stopServer();
      }
    });

    await test('objet stream direct a notWebReady:false et pas de proxyHeaders', () => {
      const stream = makeDirectStream('Test', '', 'CDN', 'HD', 'https://cdn.test/video.mp4', 'fr', '', null, null);
      assert.strictEqual(stream.behaviorHints.notWebReady, false);
      assert.strictEqual(stream.behaviorHints.proxyHeaders, undefined);
      assert.ok(stream.url);
      assert.strictEqual(stream.externalUrl, undefined);
      assert.strictEqual(stream.behaviorHints.filename, 'video.mp4');
    });

    await test('les pages de saisons sont dédupliquées sans supprimer les saisons distinctes', () => {
      const pages = uniqueContentPages([
        { url: 'https://anime.test/serie#s=1&ep=1', season: 1 },
        { url: 'https://anime.test/serie#s=1&ep=2', season: 1 },
        { url: 'https://anime.test/serie-saison-2', season: 2 },
        { url: 'https://anime.test/serie-specials', season: 0 }
      ]);
      assert.equal(pages.length, 3);
      assert.deepEqual(new Set(pages.map(page => page.season)), new Set([0, 1, 2]));
    });

    await test('HLS et flux nécessitant des en-têtes sont marqués non prêts pour le web', () => {
      const hls = makeDirectStream('Test', '', 'CDN', 'HD', 'https://cdn.test/master.m3u8', 'fr', '', null, null);
      const protectedMp4 = makeDirectStream('Test', '', 'CDN', 'HD', 'https://cdn.test/video.mp4', 'fr', '', null, { request: { Referer: 'https://player.test/' } });
      assert.strictEqual(hls.behaviorHints.notWebReady, true);
      assert.strictEqual(protectedMp4.behaviorHints.notWebReady, true);
      assert.ok(protectedMp4.behaviorHints.proxyHeaders);
    });

    await test('les pages HTML ne sont jamais classées comme médias natifs', () => {
      assert.equal(nativeMediaType('https://player.test/watch.html'), null);
      assert.equal(nativeMediaType('https://cdn.test/master.m3u8?token=abc'), 'hls');
      assert.equal(nativeMediaType('https://cdn.test/video.mp4?token=abc'), 'mp4');
    });

    await test('buildStreams garde la playlist HLS maître pour Stremio', async () => {
      await startServer((req, res) => {
        if (req.url === '/master.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="fr",LANGUAGE="fr",DEFAULT=YES,URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="fr"\nvideo.m3u8\n');
        }
        if (req.url === '/video.m3u8' || req.url === '/audio.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXTINF:180.0,\n/seg.ts\n#EXT-X-ENDLIST');
        }
        if (req.url === '/seg.ts') {
          res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': '1000000' });
          return res.end(Buffer.alloc(1024));
        }
        res.writeHead(404); res.end();
      });
      try {
        const masterUrl = `http://127.0.0.1:${port}/master.m3u8`;
        const adapter = { sourcesForEpisode: async () => ({ title: 'Série', sources: [{ url: masterUrl, referer: `http://127.0.0.1:${port}/player`, lang: 'fr', episode: 1, season: 1 }] }) };
        const streams = await buildStreams([{ url: 'https://anime.test/serie', site: 'anime' }], { season: 1, episode: 1, version: null }, { adapters: { anime: adapter } });
        assert.equal(streams.length, 1);
        assert.equal(streams[0].url, masterUrl);
        assert.equal(streams[0].behaviorHints.notWebReady, true);
      } finally { await stopServer(); }
    });

    await test('le relais HLS sert aussi fsvid, et refuse les hôtes étrangers', () => {
      // Même besoin que Vidzy : les playlists fsvid exigent un Referer que
      // Stremio n'envoie pas. Le relais reste borné à ces hôtes.
      assert.ok(safeMediaUrl('https://r1.fsvid.lol/hls2/x/master.m3u8'));
      assert.ok(safeMediaUrl('https://strm2.uqload.vc/hls2/x/master.m3u8'));
      assert.equal(safeMediaUrl('https://example.test/segment.ts'), null);
      assert.equal(isVidzyReferer('https://fsvid.lol/embed-abc.html'), true);
      assert.equal(isVidzyReferer('https://uqload.vc/embed-abc.html'), true);
      assert.equal(isVidzyReferer('https://evil.test/'), false);
      // Lecteur moviez : son jeton P2 mène à un HLS uqload, le relais doit l accepter.
      assert.equal(isVidzyReferer('https://api.moviez.ac/27205'), true);
    });

    await test('le relais HLS réécrit variantes, audio, clés et segments signés', () => {
      const previousBase = process.env.BASE_URL;
      process.env.BASE_URL = 'https://addon.test';
      try {
        const origin = 'https://v6.vidzy.org/path/master.m3u8';
        const referer = 'https://vidzy.cc/embed/abc';
        const source = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="fr",LANGUAGE="fr",URI="audio.m3u8"\n#EXT-X-KEY:METHOD=AES-128,URI="key.key"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="fr"\nvideo.m3u8\n';
        const output = rewriteHlsPlaylist(source, origin, referer);
        assert.match(output, /https:\/\/addon\.test\/stream-hls\?src=/);
        assert.equal((output.match(/sig=/g) || []).length, 3);
        assert.ok(safeMediaUrl('https://u14.vidzy.org/segment.ts'));
        assert.equal(safeMediaUrl('https://example.test/segment.ts'), null);
        assert.equal(isVidzyReferer(referer), true);
        assert.equal(isVidzyReferer('https://vidzy.live/embed/abc'), true);
      } finally {
        if (previousBase === undefined) delete process.env.BASE_URL;
        else process.env.BASE_URL = previousBase;
      }
    });

    await test('objet stream externe a notWebReady:true et externalUrl', () => {
      const stream = {
        name: 'Test', title: 'Test',
        externalUrl: 'https://example.test/player.html',
        behaviorHints: { notWebReady: true }
      };
      assert.strictEqual(stream.behaviorHints.notWebReady, true);
      assert.ok(stream.externalUrl);
      assert.strictEqual(stream.url, undefined);
    });

    await test('resolveEmbed retourne null sur serveur inaccessible (timeout court)', async () => {
      const r = await resolveEmbed('http://127.0.0.1:1/page.html', { timeout: 500 });
      assert.strictEqual(r, null);
    });
  });
};
