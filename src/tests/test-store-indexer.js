'use strict';

const assert = require('node:assert/strict');
const store = require('../store');
const { indexResult, pagesForContent, canonicalSeriesTitle } = require('../indexer');
const { explicitSeasonNumberFromTitle } = require('../utils/episodes');

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Store et indexeur', async () => {
    await test('upsertContent crée et récupère un contenu', () => {
      const id = store.upsertContent({
        id: 'test:1', title: 'Test Content', year: 2024, type: 'movie',
        synopsis: 'desc', poster: 'poster.png', genres: ['action']
      });
      assert.strictEqual(id, 'test:1');
      const c = store.getContent('test:1');
      assert.ok(c);
      assert.strictEqual(c.title, 'Test Content');
      assert.strictEqual(c.type, 'movie');
    });

    await test('upsertPage et pagesForContent lient page à contenu', () => {
      const cid = 'test:page-content-2';
      store.upsertContent({ id: cid, title: 'Page Content', type: 'movie' });
      store.upsertPage({ url: 'https://example.test/page1', site: 'test', contentId: cid, season: 1, episode: 1, status: 200 });
      const pages = pagesForContent(cid);
      assert.ok(Array.isArray(pages));
      assert.ok(pages.length >= 1);
      assert.ok(pages.some((p) => p.url === 'https://example.test/page1'));
    });

    await test('indexResult crée un id fsf: et indexe le contenu', () => {
      const id = indexResult('test', {
        title: 'Indexed Movie', url: 'https://example.test/indexed-1', year: 2024,
        type: 'movie', synopsis: 'syn', poster: 'poster.jpg', genres: ['drama']
      }, 'movie');
      assert.ok(id.startsWith('fsf:test:'));
      const c = store.getContent(id);
      assert.ok(c);
      assert.strictEqual(c.title, 'Indexed Movie');
    });

    await test('les saisons et spéciaux partagent une série canonique', () => {
      assert.equal(canonicalSeriesTitle('One-Punch Man - Saison 2'), 'One-Punch Man');
      assert.equal(canonicalSeriesTitle('One Punch Man - Specials'), 'One Punch Man');
      assert.equal(explicitSeasonNumberFromTitle('One Punch Man'), null);
      assert.equal(explicitSeasonNumberFromTitle('One Punch Man - Saison 3'), 3);
      assert.equal(explicitSeasonNumberFromTitle('One Punch Man - Specials'), 0);
      const base = `test:series-${Date.now()}`;
      const seasons = [
        ['One Punch Man - Saison 1', 's1'],
        ['One Punch Man - Saison 2', 's2'],
        ['One Punch Man - Specials', 'sp']
      ].map(([title, slug]) => indexResult('series-test', {
        title, url: `https://example.test/${base}-${slug}`, type: 'series',
        poster: `https://example.test/${slug}.jpg`, episodes: [{ season: slug === 'sp' ? 0 : Number(slug.slice(1)), episode: 1, title: 'Episode 1', poster: `https://example.test/${slug}-episode.jpg` }]
      }, 'series'));
      assert.equal(new Set(seasons).size, 1);
      assert.equal(indexResult('series-test', { title: 'One-Punch Man - Saison 1', url: `https://example.test/${base}-hyphen`, type: 'series' }, 'series'), seasons[0]);
      assert.equal(store.getContent(seasons[0]).title, 'One-Punch Man');
      assert.ok(store.getContent(seasons[0]).poster);
      assert.equal(store.episodesFor(seasons[0]).length, 3);
      assert.equal(store.episodesFor(seasons[0]).find(ep => ep.season === 0).poster, 'https://example.test/sp-episode.jpg');
      const pages = pagesForContent(seasons[0]);
      assert.deepEqual(new Set(pages.map(page => page.season)), new Set([0, 1, 2]));
      assert.ok(store.getContent(seasons[0]).poster);
    });

  });
};
