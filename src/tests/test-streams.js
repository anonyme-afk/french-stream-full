'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { resolveDirectStream } = require('../streams');
const { probeStream } = require('../probe');
const { resolveEmbed } = require('../embed-resolver');
const { makeDirectStream } = require('../stream-builder');
const { uniqueContentPages } = require('../stream-builder');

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

  runner.suite('Pipeline de streams et contrat Stremio', async () => {
    test('resolveDirectStream retourne null sur page .html non résoluble', async () => {
      const r = await resolveDirectStream('http://127.0.0.1:1/page.html', 'http://referer.test/');
      assert.strictEqual(r, null);
    });

    test('probeStream retourne compatible:false sur URL injoignable', async () => {
      const r = await probeStream('http://127.0.0.1:1/video.mp4', 'http://referer.test/');
      assert.strictEqual(r.compatible, false);
    });

    test('probeStream identifie un flux HLS .m3u8 valide', async () => {
      await startServer((req, res) => {
        if (req.url === '/playlist.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          res.end('#EXTM3U\n#EXTINF:10.0,\n/seg.ts\n#EXT-X-ENDLIST');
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
      } finally {
        await stopServer();
      }
    });

    test('probeStream refuse une playlist HLS dont le segment est inaccessible', async () => {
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

    test('probeStream filtre un HLS trop court (<120s)', async () => {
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

    test('probeStream identifie un MP4 avec content-length correct', async () => {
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

    test('probeStream filtre un MP4 trop petit (<500KB)', async () => {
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

    test('objet stream direct a notWebReady:false et pas de proxyHeaders', () => {
      const stream = makeDirectStream('Test', '', 'CDN', 'HD', 'https://cdn.test/video.mp4', 'fr', '', null, null);
      assert.strictEqual(stream.behaviorHints.notWebReady, false);
      assert.strictEqual(stream.behaviorHints.proxyHeaders, undefined);
      assert.ok(stream.url);
      assert.strictEqual(stream.externalUrl, undefined);
      assert.strictEqual(stream.behaviorHints.filename, 'video.mp4');
    });

    test('les pages de saisons sont dédupliquées sans supprimer les saisons distinctes', () => {
      const pages = uniqueContentPages([
        { url: 'https://anime.test/serie#s=1&ep=1', season: 1 },
        { url: 'https://anime.test/serie#s=1&ep=2', season: 1 },
        { url: 'https://anime.test/serie-saison-2', season: 2 },
        { url: 'https://anime.test/serie-specials', season: 0 }
      ]);
      assert.equal(pages.length, 3);
      assert.deepEqual(new Set(pages.map(page => page.season)), new Set([0, 1, 2]));
    });

    test('HLS et flux nécessitant des en-têtes sont marqués non prêts pour le web', () => {
      const hls = makeDirectStream('Test', '', 'CDN', 'HD', 'https://cdn.test/master.m3u8', 'fr', '', null, null);
      const protectedMp4 = makeDirectStream('Test', '', 'CDN', 'HD', 'https://cdn.test/video.mp4', 'fr', '', null, { request: { Referer: 'https://player.test/' } });
      assert.strictEqual(hls.behaviorHints.notWebReady, true);
      assert.strictEqual(protectedMp4.behaviorHints.notWebReady, true);
      assert.ok(protectedMp4.behaviorHints.proxyHeaders);
    });

    test('objet stream externe a notWebReady:true et externalUrl', () => {
      const stream = {
        name: 'Test', title: 'Test',
        externalUrl: 'https://example.test/player.html',
        behaviorHints: { notWebReady: true }
      };
      assert.strictEqual(stream.behaviorHints.notWebReady, true);
      assert.ok(stream.externalUrl);
      assert.strictEqual(stream.url, undefined);
    });

    test('resolveEmbed retourne null sur serveur inaccessible (timeout court)', async () => {
      const r = await resolveEmbed('http://127.0.0.1:1/page.html', { timeout: 500 });
      assert.strictEqual(r, null);
    });
  });
};
