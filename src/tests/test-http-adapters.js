'use strict';

const assert = require('node:assert/strict');
const { DleAdapter } = require('../adapters/dle');
const { detectContentType } = require('../adapters/movies');
const { AnimeAdapter } = require('../adapters/anime');

module.exports = function (runner) {
  const { test } = runner;

  // NOTE : le runner exécute chaque `return runner.suite(...)` en séquence.
  // Deux `return` dans la même fonction rendaient la seconde suite inatteignable :
  // les 7 tests de ce fichier (dont la détection film/série) ne s'exécutaient jamais.
  return runner.suite('Adapters et détection de contenu', async () => {
    await test('detectContentType identifie série et film', () => {
      assert.strictEqual(detectContentType('<div id="serie-config" data-news-id="42"></div>'), 'series');
      assert.strictEqual(detectContentType('<div id="film-data" data-newsid="43"></div>'), 'movie');
      assert.strictEqual(detectContentType('<main>autre</main>'), null);
      assert.strictEqual(detectContentType(''), null);
    });

    await test('DleAdapter.parseListing lit les cartes du listing du site', () => {
      // Markup reel de /films/ : le lien ET le libelle vivent dans la meme
      // balise <a class="short-poster" href="…" alt="…">, et l'annee est
      // publiee AVANT l'affiche dans « short-year ». Decouper sur les <div>
      // echouait : « short-in », « short-year » et « short-title » contiennent
      // tous « short » (mesure : 90 fragments pour 18 fiches, 0 resultat).
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
      const sample = '<div class="short"><div class="short-in nl">'
        + '<div class="short-year"><a href="/index.php?do=xfsearch&amp;xf=2026">2026</a></div>'
        + '<a class="short-poster img-box with-mask" href="/index.php?newsid=15141104" alt="Clayface">'
        + '<img src="https://image.tmdb.org/t/p/w300/a.jpg" alt=" Clayface affiche " />'
        + '</a><div class="short-title">Clayface</div></div></div>';
      const items = dle.parseListing(sample);
      assert.equal(items.length, 1, 'une carte doit donner une fiche');
      assert.equal(items[0].title, 'Clayface');
      assert.equal(items[0].url, 'https://x.test/index.php?newsid=15141104');
      assert.equal(items[0].year, 2026);
      assert.equal(items[0].poster, 'https://image.tmdb.org/t/p/w300/a.jpg');
    });

    await test('parseListing ignore les balises qui ne sont pas des fiches', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
      const bruit = '<a href="/index.php?do=xfsearch&amp;xf=HD">HD</a>'
        + '<a href="/reglement.html">Règlement</a>'
        + '<a class="short-poster" href="/index.php?newsid=42" alt="Vrai film"></a>';
      const items = dle.parseListing(bruit);
      assert.equal(items.length, 1);
      assert.equal(items[0].title, 'Vrai film');
    });

    await test('browse suit la pagination du listing au lieu de relire la page 1', () => {
      // Le listing compte des milliers de pages (1344 pour les films) : sans
      // `skip`, Stremio recevait toujours les mêmes 18 titres.
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test', listing: { movie: '/films/' } });
      assert.strictEqual(dle.listingUrl('/films/', 0), 'https://x.test/films/');
      assert.strictEqual(dle.listingUrl('/films/', 20), 'https://x.test/index.php?cstart=20&do=cat&category=films');
      assert.strictEqual(dle.listingUrl('/series/', 40), 'https://x.test/index.php?cstart=40&do=cat&category=series');
      assert.strictEqual(dle.listingUrl('/films/', undefined), 'https://x.test/films/');
    });

    await test('DleAdapter.parseSearchItems extrait un résultat valide', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
      const sample = `<div class='search-item' onclick="location.href='/1498756-naruto-test-2025.html'"><div class='search-poster'><img src='https://image.tmdb.org/t/p/w500/x.jpg' alt='Naruto Test' loading='lazy'></div><div class='search-info'><div class='search-title'>Naruto Test (2025)</div></div></div>`;
      const items = dle.parseSearchItems(sample);
      assert.strictEqual(items.length, 1);
      assert.strictEqual(items[0].title, 'Naruto Test');
      assert.strictEqual(items[0].year, 2025);
      assert.ok(items[0].url);
    });

    await test('parseSearchItems accepte les variantes d’images et d’ordre d’attributs', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
      const html = `<div class="search-item" data-kind="series" onclick="location.href='/1498757-second.html'"><div class="search-info"><div class="search-title">Second Title (2024)</div></div><img data-src="/posters/second.jpg" alt="Second Title"></div>
        <div class='search-item' onclick="location.href='/1498758-third.html'"><div class='search-title'>Third Title</div><img src='/posters/third.jpg'></div>
        <div class="search-item"><a href="/1498759-link-based.html"><span class="search-title">Link Based</span></a><img src="/posters/link.jpg"></div>`;
      const items = dle.parseSearchItems(html);
      assert.strictEqual(items.length, 3);
      assert.strictEqual(items[0].title, 'Second Title');
      assert.strictEqual(items[0].year, 2024);
      assert.strictEqual(items[0].poster, 'https://x.test/posters/second.jpg');
      assert.strictEqual(items[1].title, 'Third Title');
      assert.strictEqual(items[2].url, 'https://x.test/1498759-link-based.html');
      assert.strictEqual(items[2].poster, 'https://x.test/posters/link.jpg');
    });

    await test('parseSearchItems lit une carte de série dont les liens sont dans data-seasons', () => {
      // Forme réelle renvoyée par le site pour « Sherlock » : la carte n'a
      // aucun href, seulement un onclick et un attribut data-seasons. Avant,
      // elle était jetée et la série n'apparaissait jamais dans Stremio.
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
      const html = `<div class='search-item search-series' onclick='showSeasons(this)' data-seasons='[{&quot;n&quot;:1,&quot;l&quot;:&quot;\/10450-sherlock-saison-1.html&quot;,&quot;p&quot;:&quot;https:\/\/img.test\/s1.jpg&quot;},{&quot;n&quot;:2,&quot;l&quot;:&quot;\/10451-sherlock-saison-2.html&quot;,&quot;p&quot;:&quot;https:\/\/img.test\/s2.jpg&quot;}]'><div class='search-poster'><img src='https://img.test/s1.jpg' alt='Sherlock' loading='lazy'></div><div class='search-info'><div class='search-title'>Sherlock - série</div></div></div>`;
      const items = dle.parseSearchItems(html);
      assert.strictEqual(items.length, 2, 'une entrée par saison');
      assert.strictEqual(items[0].title, 'Sherlock - Saison 1');
      assert.strictEqual(items[0].url, 'https://x.test/10450-sherlock-saison-1.html');
      assert.strictEqual(items[0].poster, 'https://img.test/s1.jpg');
      assert.strictEqual(items[1].title, 'Sherlock - Saison 2');
    });

    await test('parseSearchItems accepte aussi data-href et data-url', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
      const html = `<div class='search-item' data-href='/1-a.html'><div class='search-title'>Via Data Href</div></div>
        <div class='search-item'><div class='search-title'>Via Data Url</div><div data-url='/2-b.html'></div></div>`;
      const items = dle.parseSearchItems(html);
      assert.strictEqual(items.length, 2);
      assert.strictEqual(items[0].url, 'https://x.test/1-a.html');
      assert.strictEqual(items[1].url, 'https://x.test/2-b.html');
    });

    await test('une fiche anime reste une série si son API épisodes est vide', async () => {
      const http = require('node:http');
      const server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><head><meta property="og:image" content="/poster.jpg"></head><body><h1>Anime Test</h1><div id="serie-config" data-news-id="42"></div></body></html>');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = server.address().port;
      try {
        const anime = new AnimeAdapter('anime-test', { baseUrl: `http://127.0.0.1:${port}`, enabled: true });
        const detail = await anime.extractContent(`http://127.0.0.1:${port}/42-anime-test.html`);
        assert.equal(detail.type, 'series');
        assert.deepEqual(detail.episodes, []);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    await test('recherche anime conserve l’affiche des spéciaux', () => {
      const anime = new AnimeAdapter('anime-test', { baseUrl: 'https://anime.test', enabled: true });
      const html = `<div class='search-item' onclick="location.href='/42-specials.html'"><div class='search-poster'><img src='https://images.test/special.jpg' alt='Anime - Specials' loading='lazy'></div><div class='search-info'><div class='search-title'>Anime - Specials (2024)</div></div></div>`;
      const items = anime.parseSearchItems(html);
      assert.equal(items.length, 1);
      assert.equal(items[0].title, 'Anime - Specials');
      assert.equal(items[0].poster, 'https://images.test/special.jpg');
    });

    await test('DleAdapter.enabled reflète la configuration', () => {
      assert.strictEqual(new DleAdapter('test', { baseUrl: '', enabled: true }).enabled, false);
      assert.strictEqual(new DleAdapter('test', { baseUrl: 'https://example.test', enabled: true }).enabled, true);
      assert.strictEqual(new DleAdapter('test', { baseUrl: 'https://EXEMPLE.test', enabled: true }).enabled, false);
    });

    await test('DleAdapter.pickHosts trie par priorité', () => {
      const dle = new DleAdapter('test', { baseUrl: 'https://example.test', enabled: true });
      const picked = dle.pickHosts({ 'inconnu.host': 'http://u1', fsvid: 'http://u2', netu: 'http://u3' });
      assert.strictEqual(picked.length, 3);
      assert.strictEqual(picked[0].host, 'fsvid');
      assert.strictEqual(picked[picked.length - 1].host, 'inconnu.host');
      // Une entrée dont l'URL est vide ne doit pas produire de source fantôme.
      assert.strictEqual(dle.pickHosts({ fsvid: '', vidzy: 'http://u4' }).length, 1);
    });
  });
};
