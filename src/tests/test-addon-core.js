'use strict';

// Tests du noyau partagé (src/addon-core.js) : contrat Stremio des réponses
// catalogue et flux, y compris quand une source est en panne.
const assert = require('node:assert/strict');
const http = require('node:http');
const { addonBuilder } = require('stremio-addon-sdk');
const { registerHandlers, toMeta, streamResult } = require('../addon-core');
const { indexResult } = require('../indexer');
const { createManifest } = require('../manifest');

module.exports = function (runner) {
  const { test } = runner;

  const SITES = { animeSite: { enabled: true }, movieSeriesSite: { enabled: true, baseUrl: '' } };

  function buildWith(adapters) {
    const builder = new addonBuilder(createManifest('https://addon.test'));
    registerHandlers(builder, { SITES, adapters });
    return builder.getInterface();
  }

  return runner.suite('Noyau de l’add-on (handlers partagés)', async () => {
    await test('toMeta projette une fiche interne au format Stremio', () => {
      const meta = toMeta({ id: 'fsf:movies:abc', type: 'movie', title: 'Dune', poster: 'p.jpg', year: 2021, genres: ['SF'] });
      assert.equal(meta.name, 'Dune');
      assert.equal(meta.releaseInfo, '2021');
      assert.equal(meta.posterShape, 'poster');
      assert.deepEqual(meta.genres, ['SF']);
      const bare = toMeta({ id: 'x', type: 'movie', title: 'Sans rien' });
      assert.equal(bare.poster, undefined);
      assert.equal(bare.releaseInfo, undefined);
    });

    await test('streamResult retourne un objet Stremio minimal', () => {
      assert.deepEqual(streamResult([]), { streams: [] });
    });

    await test('le catalogue renvoie metas:[] au lieu d’une erreur quand les sources échouent', async () => {
      // C'est le comportement corrigé : avant, toute panne remontait en 500
      // ("handler error") et Stremio affichait un échec de catalogue.
      const adapter = {
        search: async () => { throw new Error('site indisponible'); },
        detectContentType: async () => 'movie'
      };
      const iface = buildWith({ movies: adapter });
      const result = await iface.get('catalog', 'movie', 'fsf-movies', { search: 'dune' });
      assert.deepEqual(result.metas, []);
    });

    await test('une variante de recherche en échec n’empêche pas la suivante', async () => {
      // Constat réel : « The Super Mario » échouait (403) et le disjoncteur
      // bloquait alors « Super Mario », pourtant valide : zéro résultat.
      const calls = [];
      const adapter = {
        baseUrl: 'https://site.test',
        search: async (q) => {
          calls.push(q);
          if (/^the /i.test(q)) throw new Error('HTTP 403 recherche movies');
          return [{ title: 'Super Mario Bros.', url: 'https://site.test/1-mario.html', type: 'movie' }];
        },
        detectContentType: async () => 'movie'
      };
      const iface = buildWith({ movies: adapter });
      const result = await iface.get('catalog', 'movie', 'fsf-movies', { search: 'The Super Mario' });
      assert.ok(calls.some((q) => /^super mario$/i.test(q)), 'la variante sans article doit être essayée');
      assert.ok(result.metas.length > 0, 'la fiche trouvée par la 2e variante doit être renvoyée');
    });

    await test('le catalogue maintient le contrat metas[] sur une recherche vide', async () => {
      const iface = buildWith({});
      const result = await iface.get('catalog', 'movie', 'fsf-movies', {});
      assert.deepEqual(result.metas, []);
      const blank = await iface.get('catalog', 'movie', 'fsf-movies', { search: '   ' });
      assert.deepEqual(blank.metas, []);
    });

    await test('le handler stream ignore un identifiant inconnu sans planter', async () => {
      const iface = buildWith({});
      const result = await iface.get('stream', 'movie', 'fsf:movies:deadbeef:1:2');
      assert.deepEqual(result.streams, []);
      const junk = await iface.get('stream', 'movie', 'n-importe-quoi');
      assert.deepEqual(junk.streams, []);
    });

    await test('le handler meta renvoie meta:null pour un id FSF inconnu', async () => {
      const iface = buildWith({});
      const result = await iface.get('meta', 'movie', 'fsf:movies:deadbeef');
      assert.equal(result.meta, null);
    });

    await test('une source bloquée ne coupe pas les résultats de l’autre', async () => {
      // Constat réel : le site anime répond 429 quelques minutes, et avant ce
      // correctif TOUTE recherche revenait vide ("les sites sources n'ont pas
      // tous répondu"). Une source épuisée ne doit plus masquer l'autre.
      const movies = {
        baseUrl: 'https://movies.test',
        search: async () => [{ title: 'Dune', url: 'https://movies.test/1-dune.html', year: 2021, type: 'series' }],
        detectContentType: async () => 'movie'
      };
      const animeBroken = { search: async () => { throw new Error('HTTP 429 recherche anime'); } };
      const iface = buildWith({ movies, anime: animeBroken });
      const result = await iface.get('catalog', 'movie', 'fsf-movies', { search: 'dune' });
      assert.equal(result.metas.length, 1, 'le film trouvé doit être renvoyé malgré l’autre source en 429');
      assert.equal(result.metas[0].name, 'Dune');
    });

    await test('deux sources en panne renvoient metas:[] sans lever', async () => {
      const broken = { search: async () => { throw new Error('HTTP 429'); } };
      const iface = buildWith({ movies: broken, anime: broken });
      const result = await iface.get('catalog', 'movie', 'fsf-movies', { search: 'dune' });
      assert.deepEqual(result.metas, []);
    });

    await test('le cache évite de relancer une recherche identique', async () => {
      let searches = 0;
      const movies = {
        search: async () => { searches++; return [{ title: 'Alien', url: 'https://movies.test/9-alien.html', year: 1979, type: 'series' }]; },
        detectContentType: async () => 'movie'
      };
      const iface = buildWith({ movies });
      const first = await iface.get('catalog', 'movie', 'fsf-movies', { search: 'alien' });
      const searchesAfterFirst = searches;
      const second = await iface.get('catalog', 'movie', 'fsf-movies', { search: 'ALIEN' });
      assert.equal(searches, searchesAfterFirst, 'la casse ne doit pas forcer une nouvelle recherche');
      assert.deepEqual(second.metas, first.metas);
    });

    await test('deux appels stream identiques ne relancent pas la résolution', async () => {
      let calls = 0;
      const server = http.createServer((req, res) => {
        calls++;
        res.writeHead(404); res.end();
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = server.address().port;
      try {
        const adapter = {
          sourcesForEpisode: async () => ({
            title: 'Série test',
            sources: [{ url: `http://127.0.0.1:${port}/player.html`, lang: 'fr', season: 1, episode: 1 }]
          })
        };
        const iface = buildWith({ anime: adapter });
        const streamArgs = ['stream', 'series', 'fsf:anime:abc123'];
        const contentId = indexResult('anime', { title: 'Série test', url: `http://127.0.0.1:${port}/serie`, type: 'series', episodes: [{ season: 1, episode: 1, title: 'Ep 1' }] }, 'series');
        streamArgs[2] = `${contentId}:1:1`;
        const first = await iface.get(...streamArgs);
        const callsAfterFirst = calls;
        const second = await iface.get(...streamArgs);
        assert.deepEqual(second, first);
        assert.equal(calls, callsAfterFirst, 'le cache de résolution doit éviter une seconde exploration réseau');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });
};
