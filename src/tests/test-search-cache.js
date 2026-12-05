'use strict';

// Tests du cache de recherche : le cahier des charges de config/sites.json
// annonce cacheSearchMinutes, mais aucune recherche n'était mémorisée. Chaque
// recherche Stremio relançait donc une dizaine de requêtes, jusqu'au 429.
const assert = require('node:assert/strict');
const { createSearchCache } = require('../search-cache');

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Cache de recherche', async () => {
    await test('deux recherches identiques ne touchent le réseau qu’une fois', async () => {
      let calls = 0;
      const cache = createSearchCache({ ttlMs: 60000 });
      const run = () => cache.run('avatar|movie', async () => { calls++; return [{ id: 'a' }]; });
      const first = await run();
      const second = await run();
      assert.equal(calls, 1, 'la seconde recherche doit venir du cache');
      assert.deepEqual(second, first);
    });

    await test('deux recherches simultanées partagent une seule requête', async () => {
      let calls = 0;
      const cache = createSearchCache({ ttlMs: 60000 });
      const run = () => cache.run('dune|movie', async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        return [{ id: 'd' }];
      });
      const [a, b] = await Promise.all([run(), run()]);
      assert.equal(calls, 1, 'les requêtes concurrentes doivent être regroupées');
      assert.deepEqual(a, b);
    });

    await test('un échec sert le dernier résultat connu au lieu de vider la recherche', async () => {
      const cache = createSearchCache({ ttlMs: 1 });
      const good = await cache.run('naruto|series', async () => [{ id: 'n' }]);
      await new Promise((r) => setTimeout(r, 5));
      const stale = await cache.run('naruto|series', async () => { throw new Error('HTTP 429'); });
      assert.deepEqual(stale, good, 'le cache périmé doit prendre le relais sur une panne');
      assert.equal(stale.stale, undefined, 'le résultat renvoyé reste un tableau de résultats');
    });

    await test('un échec sans cache préalable remonte l’erreur', async () => {
      const cache = createSearchCache({ ttlMs: 60000 });
      await assert.rejects(() => cache.run('inconnu|movie', async () => { throw new Error('HTTP 429'); }));
    });

    await test('une liste vide n’est pas conservée comme un résultat', async () => {
      let calls = 0;
      const cache = createSearchCache({ ttlMs: 60000 });
      await cache.run('vide|movie', async () => { calls++; return []; });
      await cache.run('vide|movie', async () => { calls++; return [{ id: 'x' }]; });
      assert.equal(calls, 2, 'un résultat vide ne doit pas figer la recherche');
    });
  });
};
