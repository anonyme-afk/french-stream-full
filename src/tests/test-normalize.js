'use strict';

const assert = require('node:assert/strict');
const { norm, lev, score, isMatch, catalogScore, parseSeasonEpisode, searchVariantsWithFallback, searchMatch } = require('../utils/normalize');
const { filterEpisodeSources } = require('../utils/episodes');

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Normalisation et déduplication', async () => {
    await test('norm met en minuscule, supprime accents et ponctuation', () => {
      assert.strictEqual(norm("L'Attaque des Titans"), 'lattaque des titans');
      assert.strictEqual(norm('  ESPACES   multiples  '), 'espaces multiples');
      assert.strictEqual(norm('Café Crème'), 'cafe creme');
      assert.strictEqual(norm(null), '');
      assert.strictEqual(norm(undefined), '');
    });

    await test('lev retourne 1 pour identique, 0 pour très différent', () => {
      assert.strictEqual(lev('test', 'test'), 1);
      assert.ok(lev('test', 'tost') > 0);
      assert.ok(lev('test', 'completement diferente') < 0.5);
    });

    await test('score retourne 1 pour titre exact', () => {
      assert.strictEqual(score('naruto', 'naruto'), 1);
    });

    await test('score pénalise les faux amis', () => {
      assert.ok(score('The Matrix', 'A Glitch in the Matrix') < 0.72);
    });

    await test('isMatch refuse en dessous du seuil 0.72', () => {
      assert.strictEqual(isMatch('The Matrix', 'A Glitch in the Matrix'), false);
      assert.strictEqual(isMatch('naruto', 'Naruto Shippuden'), true);
    });

    await test('recherche retire les noms de langue et les mots de type facultatifs', () => {
      assert.ok(searchVariantsWithFallback('You Can See Everything (English)').includes('You Can See Everything'));
      assert.ok(searchVariantsWithFallback('One Piece VF').includes('One Piece'));
      assert.ok(searchVariantsWithFallback('Dune film').includes('dune'));
      assert.equal(searchMatch('You Can See Everything (English)', 'You Can See Everything', 'movie'), true);
      assert.equal(searchMatch('The Matrix', 'A Glitch in the Matrix', 'movie'), false);
    });

    await test('recherche normale ne répète pas les requêtes sans annotation de langue', () => {
      const { searchHasLanguageSuffix } = require('../utils/normalize');
      assert.equal(searchHasLanguageSuffix('Dune'), false);
      assert.equal(searchHasLanguageSuffix('Dune (2024)'), false);
      assert.equal(searchHasLanguageSuffix('Dune film'), false);
      assert.equal(searchHasLanguageSuffix('Dune (English)'), true);
      assert.equal(searchHasLanguageSuffix('One Piece VF'), true);
    });

    await test('catalogScore bonus saison pour type series', () => {
      const a = catalogScore('Death Note', 'Death Note - Saison 1', 'series');
      const b = catalogScore('Death Note', 'Death Note', 'series');
      assert.ok(a > b);
    });

    await test('parseSeasonEpisode extrait S02E05', () => {
      const r = parseSeasonEpisode('Saison 2 Episode 5');
      assert.deepStrictEqual(r, { season: 2, episode: 5 });
    });

    await test('parseSeasonEpisode extrait S02E05 format court', () => {
      const r = parseSeasonEpisode('S02E05');
      assert.deepStrictEqual(r, { season: 2, episode: 5 });
    });

    await test('filterEpisodeSources filtre par saison, épisode, version', () => {
      const sources = [
        { season: 1, episode: 1, version: 'vf', url: 'a' },
        { season: 1, episode: 2, version: 'vf', url: 'b' },
        { season: 2, episode: 1, version: 'vf', url: 'c' },
        { season: 1, episode: 1, version: 'vostfr', url: 'd' },
      ];
      const r = filterEpisodeSources(sources, { season: 1, episode: 1, version: 'vf' });
      assert.strictEqual(r.length, 1);
      assert.strictEqual(r[0].url, 'a');
    });

    await test('filterEpisodeSources ignore version quand non spécifiée', () => {
      const sources = [
        { season: 1, episode: 1, version: 'vf', url: 'a' },
        { season: 1, episode: 1, version: 'vostfr', url: 'b' },
      ];
      const r = filterEpisodeSources(sources, { season: 1, episode: 1 });
      assert.strictEqual(r.length, 2);
    });
  });
};
