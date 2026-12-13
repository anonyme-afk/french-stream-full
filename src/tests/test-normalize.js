'use strict';

const assert = require('node:assert/strict');
const { norm, lev, score, isMatch, catalogScore, parseSeasonEpisode, searchVariants, searchVariantsWithFallback, searchMatch, bestSearchMatch } = require('../utils/normalize');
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

    await test('un titre long ou traduit reste reconnu', () => {
      // Relevé sur les vrais sites : le titre complet est souvent plus long que
      // la requête, et parfois publié dans une autre langue.
      assert.equal(isMatch('Amélie Poulain', "Le Fabuleux Destin d'Amélie Poulain"), true);
      assert.equal(isMatch('Hereditary', 'Hérédité'), true);
      assert.equal(isMatch('Mario Galaxy', 'Super Mario Galaxy, le film'), true);
      assert.equal(isMatch('Plus belle la vie', 'Plus belle la vie'), true);
      // Les faux amis restent refusés.
      assert.equal(isMatch('The Matrix', 'A Glitch in the Matrix'), false);
      assert.equal(isMatch('Matrix', 'Animatrix'), false);
      assert.equal(isMatch('Bad Day', 'Bad Director'), false);
    });

    await test('le nom français et le possessif anglais restent trouvables', () => {
      // Relevé réel : le site publie « Dawson - Saison N » là où Stremio envoie
      // « Dawson's Creek », et « Le Fabuleux Destin d'Amélie Poulain » pour
      // « Amélie Poulain ».
      const dawson = [1, 2, 3].map((i) => ({ title: `Dawson - Saison ${i}`, url: `u${i}`, type: 'series' }));
      assert.ok(searchVariants("Dawson's Creek").includes('Dawson'));
      assert.ok(searchVariants("Dawson's Creek").some((v) => /^dawson creek$/i.test(v)));
      assert.equal(bestSearchMatch("Dawson's Creek", dawson, 'series').length, 3);
      // Une même fiche ne revient pas deux fois (une par variante).
      const duplicates = bestSearchMatch('Dune', [{ title: 'Dune', url: 'a' }, { title: 'Dune', url: 'a' }], 'movie');
      assert.equal(duplicates.length, 1);
    });

    await test('un article différent ne fait pas perdre le titre', () => {
      // Constat réel : Stremio envoie le titre Cinemeta « The Matrix », le site
      // source publie « Matrix ». Le score tombait à 0.60, sous le seuil 0.72,
      // donc le candidat était jeté et la recherche revenait vide alors que le
      // film est bien présent. Idem « The Witcher », « The Last of Us »,
      // « Les Soprano », « Une Vie ». Les vrais faux amis doivent rester refusés.
      assert.equal(isMatch('The Matrix', 'Matrix'), true);
      assert.equal(isMatch('Matrix', 'The Matrix'), true);
      assert.equal(isMatch('The Witcher', 'Witcher'), true);
      assert.equal(isMatch('The Last of Us', 'Last of Us'), true);
      assert.equal(isMatch('Les Soprano', 'Soprano'), true);
      assert.equal(isMatch('La Casa de Papel', 'Casa de Papel'), true);
      assert.equal(isMatch('Une Vie', 'Vie'), true);
      // Le faux ami doit rester refusé : l'article ne doit pas transformer
      // « The Matrix » en correspondance avec « A Glitch in the Matrix ».
      assert.equal(isMatch('The Matrix', 'A Glitch in the Matrix'), false);
      assert.equal(isMatch('The Witcher', 'The Witcher Blood Origin'), true);
      assert.equal(isMatch('Matrix', 'Animatrix'), false);
    });

    await test('recherche normale ne répète pas les requêtes sans annotation de langue', () => {
      const { searchHasLanguageSuffix } = require('../utils/normalize');
      assert.equal(searchHasLanguageSuffix('Dune'), false);
      assert.equal(searchHasLanguageSuffix('Dune (2024)'), false);
      assert.equal(searchHasLanguageSuffix('Dune film'), false);
      assert.equal(searchHasLanguageSuffix('Dune (English)'), true);
      assert.equal(searchHasLanguageSuffix('One Piece VF'), true);
    });

    await test('un titre traduit n’est accepté que s’il est le seul candidat', () => {
      // Constat réel : le site français publie « Les Évadés » là où Stremio
      // envoie « The Shawshank Redemption ». Aucun rapprochement de texte n'est
      // possible ; l'année seule ne suffirait pas (deux films peuvent partager
      // une année), donc on n'accepte que lorsque le site ne renvoie qu'un
      // candidat et que son année concorde à un an près.
      const { bestSearchMatch } = require('../utils/normalize');
      const seul = [{ title: 'Les Évadés', year: 1994 }];
      assert.equal(bestSearchMatch('The Shawshank Redemption', seul, 'movie', { queryYear: '1994' }).length, 1);
      // Deux candidats sans mot commun : impossible de trancher, on ne devine pas.
      const ambigus = [{ title: 'Film A', year: 1994 }, { title: 'Film B', year: 1994 }];
      assert.equal(bestSearchMatch('The Shawshank Redemption', ambigus, 'movie', { queryYear: '1994' }).length, 0);
      // Année trop éloignée : refus, même avec un seul candidat.
      assert.equal(bestSearchMatch('The Shawshank Redemption', seul, 'movie', { queryYear: '2020' }).length, 0);
      // Sans année connue, aucun rapprochement deviné.
      assert.equal(bestSearchMatch('The Shawshank Redemption', [{ title: 'Les Évadés' }], 'movie', {}).length, 0);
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
