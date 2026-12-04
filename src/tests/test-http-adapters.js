'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { fetchText, headCheck } = require('../http');
const { DleAdapter } = require('../adapters/dle');
const { detectContentType } = require('../adapters/movies');
const { AnimeAdapter } = require('../adapters/anime');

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

  runner.suite('Client HTTP et redirections', async () => {
    test('fetchText récupère du contenu depuis un serveur local', async () => {
      await startServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body>Hello</body></html>');
      });
      try {
        const r = await fetchText(`http://127.0.0.1:${port}/`, { timeout: 5000, retries: 0 });
        assert.strictEqual(r.ok, true);
        assert.ok(r.text.includes('Hello'));
      } finally {
        await stopServer();
      }
    });

    test('fetchText retourne ok:false sur 404', async () => {
      await startServer((req, res) => {
        res.writeHead(404); res.end('Not found');
      });
      try {
        const r = await fetchText(`http://127.0.0.1:${port}/missing`, { timeout: 5000, retries: 0 });
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.status, 404);
      } finally {
        await stopServer();
      }
    });

    test('fetchText sur serveur inaccessible lève une erreur après timeout', async () => {
      let threw = false;
      try {
        await fetchText('http://127.0.0.1:1/', { timeout: 500, retries: 0 });
      } catch { threw = true; }
      assert.strictEqual(threw, true);
    });

    test('headCheck retourne content-type et content-length', async () => {
      await startServer((req, res) => {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': '500000'
        });
        res.end();
      });
      try {
        const r = await headCheck(`http://127.0.0.1:${port}/video.mp4`, 5000);
        assert.strictEqual(r.ok, true);
        assert.strictEqual(r.contentType, 'video/mp4');
        assert.strictEqual(r.contentLength, 500000);
      } finally {
        await stopServer();
      }
    });
  });

  runner.suite('Adapters et détection de contenu', () => {
    test('detectContentType identifie série et film', () => {
      assert.strictEqual(detectContentType('<div id="serie-config" data-news-id="42"></div>'), 'series');
      assert.strictEqual(detectContentType('<div id="film-data" data-newsid="43"></div>'), 'movie');
      assert.strictEqual(detectContentType('<main>autre</main>'), null);
    });

    test('une fiche anime reste une série si son API épisodes est vide', async () => {
      await startServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><head><meta property="og:image" content="/poster.jpg"></head><body><h1>Anime Test</h1><div id="serie-config" data-news-id="42"></div></body></html>');
      });
      try {
        const anime = new AnimeAdapter('anime-test', { baseUrl: `http://127.0.0.1:${port}`, enabled: true });
        const detail = await anime.extractContent(`http://127.0.0.1:${port}/42-anime-test.html`);
        assert.equal(detail.type, 'series');
        assert.deepEqual(detail.episodes, []);
      } finally {
        await stopServer();
      }
    });

    test('recherche anime accepte les variantes d’images et conserve l’affiche des spéciaux', () => {
      const anime = new AnimeAdapter('anime-test', { baseUrl: 'https://anime.test', enabled: true });
      const html = `<div class='search-item' onclick="location.href='/42-specials.html'"><div class='search-poster'><img src='https://images.test/special.jpg' alt='Anime - Specials' loading='lazy'></div><div class='search-info'><div class='search-title'>Anime - Specials (2024)</div></div></div>`;
      const items = anime.parseSearchItems(html);
      assert.equal(items.length, 1);
      assert.equal(items[0].title, 'Anime - Specials');
      assert.equal(items[0].poster, 'https://images.test/special.jpg');
    });

    test('DleAdapter.parseSearchItems extrait un résultat valide', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
      const sample = `<div class='search-item' onclick="location.href='/1498756-naruto-test-2025.html'"><div class='search-poster'><img src='https://image.tmdb.org/t/p/w500/x.jpg' alt='Naruto Test' loading='lazy'></div><div class='search-info'><div class='search-title'>Naruto Test (2025)</div></div></div>`;
      const items = dle.parseSearchItems(sample);
      assert.strictEqual(items.length, 1);
      assert.strictEqual(items[0].title, 'Naruto Test');
      assert.strictEqual(items[0].year, 2025);
      assert.ok(items[0].url);
    });

    test('DleAdapter.enabled retourne false sans baseUrl valide', () => {
      const dle = new DleAdapter('test', { baseUrl: '', enabled: true });
      assert.strictEqual(dle.enabled, false);
    });

    test('DleAdapter.enabled retourne true avec baseUrl configuré', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://example.test', enabled: true });
      assert.strictEqual(dle.enabled, true);
    });

    test('DleAdapter.hostsPriority retourne une liste non vide', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://example.test', enabled: true });
      const prio = dle.hostsPriority();
      assert.ok(Array.isArray(prio));
      assert.ok(prio.length > 0);
    });

    test('DleAdapter.pickHosts trie par priorité', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://example.test', enabled: true });
      const entry = { 'inconnu.host': 'http://u1', 'fsvid': 'http://u2', 'netu': 'http://u3' };
      const picked = dle.pickHosts(entry);
      assert.strictEqual(picked.length, 3);
      assert.strictEqual(picked[0].host, 'fsvid');
      assert.strictEqual(picked[picked.length - 1].host, 'inconnu.host');
    });
  });
};
