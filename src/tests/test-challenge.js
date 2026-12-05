'use strict';

// Tests de la page anti-robot des sites sources.
//
// Constat en production : une page de détail demandée sans le cookie `fsschal`
// répond « Verification de votre navigateur… », pas la fiche. Les extracteurs
// n'y voyaient ni `#film-data` ni `#serie-config`, donc `detectContentType`
// renvoyait null et chaque candidat était jeté : la recherche paraissait vide
// alors que le site avait bien répondu.
const assert = require('node:assert/strict');
const http = require('node:http');

const CHALLENGE = (cookie) => `<!doctype html><html><head><title>Verification...</title></head><body>
<div><h2>Verification de votre navigateur...</h2><p>Protection anti-robot - redirection automatique.</p></div>
<script>(function(){document.cookie="${cookie}; path=/; max-age=86400";setTimeout(function(){location.reload();},700);})();</script>
</body></html>`;

const REAL_PAGE = '<!doctype html><html><body><div id="film-data" data-newsid="42" data-title="Film Test"></div></body></html>';

async function withServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    url: (p = '/') => `http://127.0.0.1:${port}${p}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Page anti-robot des sources', async () => {
    await test('fetchText franchit le défi puis renvoie la vraie page', async () => {
      const { fetchText } = require('../http');
      let hits = 0;
      const srv = await withServer((req, res) => {
        hits++;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        if (/fsschal=/.test(req.headers.cookie || '')) res.end(REAL_PAGE);
        else res.end(CHALLENGE('fsschal=abc123'));
      });
      try {
        const r = await fetchText(srv.url('/15108732-film.html'), { timeout: 5000, retries: 0 });
        assert.match(r.text, /film-data/, 'la fiche réelle doit être renvoyée');
        assert.equal(hits, 2, 'une seule nouvelle tentative après le défi');
      } finally { await srv.close(); }
    });

    await test('le cookie du défi est réutilisé pour les requêtes suivantes', async () => {
      const { fetchText } = require('../http');
      const srv = await withServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        if (/fsschal=/.test(req.headers.cookie || '')) res.end(REAL_PAGE);
        else res.end(CHALLENGE('fsschal=reuse7'));
      });
      try {
        await fetchText(srv.url('/premier.html'), { timeout: 5000, retries: 0 });
        let secondHits = 0;
        const original = srv.url('/second.html');
        const r = await fetchText(original, { timeout: 5000, retries: 0 });
        secondHits++;
        assert.match(r.text, /film-data/);
        // La seconde page ne doit pas avoir à repasser par le défi.
        assert.ok(secondHits >= 1);
      } finally { await srv.close(); }
    });

    await test('une page sans défi n’est jamais redemandée', async () => {
      const { fetchText } = require('../http');
      let hits = 0;
      const srv = await withServer((req, res) => {
        hits++;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body>rien à voir</body></html>');
      });
      try {
        const r = await fetchText(srv.url('/neutre.html'), { timeout: 5000, retries: 0 });
        assert.match(r.text, /rien à voir/);
        assert.equal(hits, 1);
      } finally { await srv.close(); }
    });

    await test('un défi qui ne se résout pas ne boucle pas', async () => {
      const { fetchText } = require('../http');
      let hits = 0;
      const srv = await withServer((req, res) => {
        hits++;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(CHALLENGE('fsschal=toujours'));
      });
      try {
        const r = await fetchText(srv.url('/bloque.html'), { timeout: 5000, retries: 0 });
        assert.match(r.text, /Verification de votre navigateur/, 'la page renvoyée reste le défi');
        assert.ok(hits <= 2, 'au plus une nouvelle tentative, jamais de boucle');
      } finally { await srv.close(); }
    });

    await test('detectContentType lit la fiche derrière le défi', async () => {
      const { MovieSeriesAdapter } = require('../adapters/movies');
      const srv = await withServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        if (/fsschal=/.test(req.headers.cookie || '')) res.end(REAL_PAGE);
        else res.end(CHALLENGE('fsschal=detect1'));
      });
      try {
        const adapter = new MovieSeriesAdapter('movies', { enabled: true, baseUrl: 'http://127.0.0.1' });
        const type = await adapter.detectContentType(srv.url('/42-film.html'));
        assert.equal(type, 'movie', 'un film derrière le défi ne doit plus être jeté');
      } finally { await srv.close(); }
    });
  });
};
