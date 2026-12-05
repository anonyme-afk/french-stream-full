'use strict';

// Tests du relais HLS : signature, garde-fous d'hôte, et surtout durée de
// transfert. Un délai global de 30 s coupait les fichiers volumineux en plein
// téléchargement ; il est remplacé par un délai d'inactivité.
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { playlistSignature, isVidzyReferer, safeMediaUrl, rewriteHlsPlaylist } = require('../hls');

const VIDZY_REFERER = 'https://vidzy.cc/e/abc';
const VIDZY_SRC = 'https://v1.vidzy.org/p/master.m3u8';

// Le relais n'accepte que les hôtes Vidzy. Pour tester le transfert réel, on
// remplace les garde-fous par des équivalents laissant passer 127.0.0.1.
// stream-relay.js importe ses fonctions au chargement : il faut donc le sortir
// du cache avant de réinstaller le module avec les garde-fous assouplis.
const hlsPath = require.resolve('../hls');
const relayPath = require.resolve('../stream-relay');

function loadRelayWithLocalAllowlist() {
  const real = require.cache[hlsPath].exports;
  require.cache[hlsPath].exports = {
    ...real,
    safeMediaUrl: (value) => {
      try {
        const url = new URL(String(value));
        return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
      } catch { return null; }
    },
    isVidzyReferer: () => true
  };
  delete require.cache[relayPath];
  const relay = require('../stream-relay');
  return { relay, restore: () => { require.cache[hlsPath].exports = real; delete require.cache[relayPath]; } };
}

async function startRelay(mount) {
  const app = express();
  mount(app);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { server, port: server.address().port };
}

function relayUrl(port, src, referer = VIDZY_REFERER, sig) {
  const params = new URLSearchParams({ src, referer });
  params.set('sig', sig !== undefined ? sig : playlistSignature({ href: src }, referer));
  return `http://127.0.0.1:${port}/stream-hls?${params}`;
}

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Relais HLS signé', async () => {
    const { mountStreamHls } = require('../stream-relay');

    await test('refuse une requête sans signature', async () => {
      const { server, port } = await startRelay(mountStreamHls);
      try {
        const params = new URLSearchParams({ src: VIDZY_SRC, referer: VIDZY_REFERER });
        const res = await fetch(`http://127.0.0.1:${port}/stream-hls?${params}`);
        assert.equal(res.status, 403);
      } finally { await new Promise((r) => server.close(r)); }
    });

    await test('refuse une signature falsifiée de même longueur', async () => {
      const { server, port } = await startRelay(mountStreamHls);
      try {
        const res = await fetch(relayUrl(port, VIDZY_SRC, VIDZY_REFERER, 'a'.repeat(64)));
        assert.equal(res.status, 403);
      } finally { await new Promise((r) => server.close(r)); }
    });

    await test('refuse un hôte non autorisé avant même la signature', async () => {
      const { server, port } = await startRelay(mountStreamHls);
      try {
        const res = await fetch(relayUrl(port, 'https://evil.example.org/a.mp4'));
        assert.equal(res.status, 400);
      } finally { await new Promise((r) => server.close(r)); }
    });

    await test('refuse un referer qui n’est pas Vidzy', async () => {
      assert.equal(isVidzyReferer('https://evil.example.org/'), false);
      assert.equal(isVidzyReferer('javascript:alert(1)'), false);
      assert.equal(isVidzyReferer(VIDZY_REFERER), true);
      assert.equal(safeMediaUrl('http://v1.vidzy.org/a.m3u8'), null, 'le relais exige HTTPS');
      assert.equal(safeMediaUrl('https://evil.example.org/a.mp4'), null);
    });

    await test('transfère un média plus long que 30 s sans le couper', async () => {
      const upstream = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'video/mp4' });
        let sent = 0;
        const timer = setInterval(() => {
          if (sent >= 66) { clearInterval(timer); return res.end(); }
          res.write('x');
          sent++;
        }, 500);
        req.on('close', () => clearInterval(timer));
      });
      await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
      const up = upstream.address().port;
      const { relay, restore } = loadRelayWithLocalAllowlist();
      const { server, port } = await startRelay(relay.mountStreamHls);
      try {
        const res = await fetch(relayUrl(port, `http://127.0.0.1:${up}/m.mp4`));
        const body = await res.arrayBuffer();
        assert.equal(body.byteLength, 66, 'le transfert a été tronqué par un délai global');
      } finally {
        await new Promise((r) => server.close(r));
        await new Promise((r) => upstream.close(r));
        restore();
      }
    });

    await test('coupe une connexion figée au bout du délai d’inactivité', async () => {
      const upstream = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'video/mp4' });
        res.write('xx'); // puis plus rien : simulation d'un hébergeur bloqué
      });
      await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
      const up = upstream.address().port;
      const { relay, restore } = loadRelayWithLocalAllowlist();
      const { server, port } = await startRelay(relay.mountStreamHls);
      try {
        const startedAt = Date.now();
        const res = await fetch(relayUrl(port, `http://127.0.0.1:${up}/m.mp4`));
        const body = await res.arrayBuffer();
        const elapsed = Date.now() - startedAt;
        assert.equal(body.byteLength, 2);
        assert.ok(elapsed < 45000, `coupure trop tardive : ${elapsed}ms`);
      } finally {
        await new Promise((r) => server.close(r));
        await new Promise((r) => upstream.close(r));
        restore();
      }
    });

    await test('réécrit une playlist et signe chaque URI', () => {
      const source = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="fr",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="fr"\nvideo.m3u8\n';
      const out = rewriteHlsPlaylist(source, 'https://v6.vidzy.org/p/master.m3u8', VIDZY_REFERER);
      assert.equal((out.match(/sig=/g) || []).length, 2);
      assert.match(out, /^#EXTM3U/);
      assert.match(out, /URI="https:\/\/[^"]+\/stream-hls\?/);
    });
  });
};
