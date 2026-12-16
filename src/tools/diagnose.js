#!/usr/bin/env node
'use strict';
// Diagnostic calibre : recherche reelle + extraction + episodes + probe.
const { loadSites } = require('../config');
const store = require('../store');
const { AnimeAdapter } = require('../adapters/anime');
const { MovieSeriesAdapter } = require('../adapters/movies');
const { probeStream } = require('../probe');
const { score } = require('../utils/normalize');
    const { findCurrentMovieSeriesUrl, findRedirectedMovieSeriesUrl, discoverMovieSeriesBase } = require('../site-discovery');

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.replace(/^--/, '').split('=');
  return [m[0], m[1] ?? true];
}));

(async () => {
  if (args.selftest) {
    const assert = require('node:assert/strict');
    const { norm, isMatch, parseSeasonEpisode, score, catalogScore } = require('../utils/normalize');
    const testSites = loadSites();
    assert.equal(testSites.movieSeriesSite.enabled, true);
    assert.equal(testSites.movieSeriesSite.baseUrl, '');
    assert.ok(testSites.movieSeriesSite.discoveryUrl);
    console.log('norm =', norm("L'Attaque des Titans"));
    console.log('score naruto =', score('naruto', 'Naruto Shippuden Kai - Saison 1').toFixed(2));
    console.log('isMatch =', isMatch('naruto', 'Naruto Shippuden Kai - Saison 1'));
    console.log('parse =', JSON.stringify(parseSeasonEpisode('Saison 2 Episode 5')));
    const { DleAdapter } = require('../adapters/dle');
    const { detectContentType } = require('../adapters/movies');
    const sample = `<div class='search-item' onclick="location.href='/1498756-naruto-test-2025.html'"><div class='search-poster'><img src='https://image.tmdb.org/t/p/w500/x.jpg' alt='Naruto Test' loading='lazy'></div><div class='search-info'><div class='search-title'>Naruto Test (2025)</div></div></div>`;
    const dle = new DleAdapter('test', { baseUrl: 'https://x.test' });
    console.log('parse-search-items =', dle.parseSearchItems(sample).length + ' items (attendu: 1)');
    assert.equal(dle.parseSearchItems(sample).length, 1);
    const variedSearchHtml = `<div class="search-item" data-kind="series" onclick="location.href='/1498757-second-title.html'"><div class="search-info"><div class="search-title">Second Title (2024)</div></div><img data-src="/posters/second.jpg" alt="Second Title"></div><div class='search-item' onclick="location.href='/1498758-third-title.html'"><div class='search-title'>Third Title</div><img src='/posters/third.jpg'></div>`;
    const variedSearchItems = dle.parseSearchItems(variedSearchHtml);
    assert.equal(variedSearchItems.length, 2);
    assert.equal(variedSearchItems[0].title, 'Second Title');
    assert.equal(variedSearchItems[0].year, 2024);
    assert.equal(variedSearchItems[0].poster, 'https://x.test/posters/second.jpg');
    assert.equal(variedSearchItems[1].title, 'Third Title');
    assert.equal(variedSearchItems[1].poster, 'https://x.test/posters/third.jpg');
    const linkBasedHtml = `<div class="search-item"><a href="/1498759-link-based.html"><span class="search-title">Link Based</span></a><img src="/posters/link.jpg"></div>`;
    assert.equal(dle.parseSearchItems(linkBasedHtml)[0].title, 'Link Based');
    assert.equal(dle.parseSearchItems(linkBasedHtml)[0].url, 'https://x.test/1498759-link-based.html');
    assert.equal(dle.parseSearchItems(linkBasedHtml)[0].poster, 'https://x.test/posters/link.jpg');
    assert.equal(detectContentType('<div id="serie-config" data-news-id="42"></div>'), 'series');
    assert.equal(detectContentType('<div id="film-data" data-newsid="43"></div>'), 'movie');
    assert.equal(detectContentType('<main class="not-a-content-page"></main>'), null);
    assert.equal(score('Breaking Bad', 'Breaking Bad - Saison 2'), 1);
    assert.ok(score('The Boys', 'The Boys - Saison 4') > score('The Boys', 'The Boys in the Band'));
    assert.ok(catalogScore('Death Note', 'Death Note - Saison 1', 'series') > catalogScore('Death Note', 'Death Note', 'series'));
    assert.equal(isMatch('The Matrix', 'A Glitch in the Matrix'), false);
    const { streamCacheKey, parseContentVideoId, uniqueContentPages, extractDirectVideoUrl, unpack, decodePackedVideo } = require('../streams');
    const { seasonNumberFromTitle, episodeNumberFromKey, episodeCoordinatesFromKey, episodeLabel, filterEpisodeSources } = require('../utils/episodes');
    const packedFixture = `eval(function(p,a,c,k,e,d){return p}('0',10,1,'https://cdn.example.test/video.m3u8'.split('|'),0,{}))`;
    assert.equal(unpack(packedFixture), 'https://cdn.example.test/video.m3u8');
    assert.equal(decodePackedVideo(packedFixture), 'https://cdn.example.test/video.m3u8');
    assert.equal(unpack(`eval(function(p,a,c,k,e,d){return p}('0',10,1,'x'.split('|'),0,{}))`), 'x');
    const base62Words = Array.from({ length: 37 }, (_, i) => i === 36 ? 'video' : `unused${i}`).join('|');
    assert.equal(unpack(`eval(function(p,a,c,k,e,d){return p}('A',62,37,'${base62Words}'.split('|'),0,{}))`), 'video');
    assert.notEqual(
      streamCacheKey('https://site.test/show#ep=1&v=vf', { season: 1, episode: 1 }),
      streamCacheKey('https://site.test/show#ep=1&v=vf', { season: 1, episode: 2 })
    );
    assert.notEqual(
      streamCacheKey('https://site.test/show#ep=1&v=vf', { season: 0, episode: 1 }),
      streamCacheKey('https://site.test/show#ep=1&v=vf', { season: 1, episode: 1 })
    );
    assert.notEqual(
      streamCacheKey('https://site.test/show#ep=1&v=vf', { season: 1, episode: 1, version: 'vf' }),
      streamCacheKey('https://site.test/show#ep=1&v=vf', { season: 1, episode: 1, version: 'vostfr' })
    );
    assert.deepEqual(parseContentVideoId('fsf:movies:abc123:1:7'), { contentId: 'fsf:movies:abc123', season: 1, episode: 7 });
    assert.deepEqual(parseContentVideoId('fsf:anime:def456:S2E3'), { contentId: 'fsf:anime:def456', season: 2, episode: 3 });
    assert.deepEqual(parseContentVideoId('fsf:anime:def456:S0E1'), { contentId: 'fsf:anime:def456', season: 0, episode: 1 });
    assert.equal(parseContentVideoId('fsf:anime:def456:bad'), null);
    assert.equal(seasonNumberFromTitle('One Punch Man - Specials'), 0);
    assert.equal(seasonNumberFromTitle('L’Attaque des Titans - OAV'), 0);
    assert.equal(seasonNumberFromTitle('L’Attaque des Titans - Saison 3 - OAV'), 0);
    assert.equal(seasonNumberFromTitle('Naruto OVA'), 0);
    assert.equal(seasonNumberFromTitle('Doctor Who Special'), 0);
    assert.equal(seasonNumberFromTitle('Breaking Bad - Saison 1'), 1);
    assert.equal(episodeNumberFromKey('0', 0), 1);
    assert.equal(episodeNumberFromKey('0', 1), 0);
    assert.deepEqual(episodeCoordinatesFromKey('S00E01', 1), { season: 0, episode: 1 });
    assert.deepEqual(episodeCoordinatesFromKey('S02E03', 1), { season: 2, episode: 3 });
    assert.deepEqual(episodeCoordinatesFromKey('OVA 2', 1), { season: 0, episode: 2 });
    assert.deepEqual(episodeCoordinatesFromKey('4', 2), { season: 2, episode: 4 });
    assert.equal(episodeLabel(0, 2, 'vf'), 'Spécial 2 (VF)');
    const { episodePagesForItem } = require('../indexer');
    const manyEpisodes = Array.from({ length: 250 }, (_, index) => ({ season: 1, episode: index + 1, version: 'vf' }));
    const indexedEpisodePages = episodePagesForItem({ url: 'https://site.test/series', episodes: manyEpisodes }, 'anime', 'fsf:anime:test');
    assert.equal(indexedEpisodePages.length, 250);
    assert.equal(indexedEpisodePages[249].episode, 250);
    assert.deepEqual(filterEpisodeSources([
      { season: 0, episode: 1, url: 'special' },
      { season: 1, episode: 1, url: 'regular' }
    ], { season: 0, episode: 1 }).map(source => source.url), ['special']);
    assert.equal(uniqueContentPages([
      { site: 'movies', url: 'https://site.test/show' },
      { site: 'movies', url: 'https://site.test/show#ep=1&v=vf' },
      { site: 'movies', url: 'https://site.test/show#ep=2&v=vostfr' }
    ]).length, 1);
    assert.equal(extractDirectVideoUrl('{"file":"https:\\/\\/cdn.example.test\\/episode.m3u8?sig=abc"}'), 'https://cdn.example.test/episode.m3u8?sig=abc');
    assert.equal(findCurrentMovieSeriesUrl('<a href="https://ads.example.test">Publicité</a><a href="https://new.example.test/">Regarder en streaming</a>', 'https://relay.example.test/'), 'https://new.example.test');
    assert.equal(findRedirectedMovieSeriesUrl('https://new.example.test/path', 'https://relay.example.test/'), 'https://new.example.test');
    assert.equal(findRedirectedMovieSeriesUrl('https://relay.example.test/new', 'https://relay.example.test/'), null);
    assert.equal(findRedirectedMovieSeriesUrl('javascript:alert(1)', 'https://relay.example.test/'), null);
    const { addonBuilder } = require('stremio-addon-sdk');
    const { ADDON_ID, ADDON_VERSION, createManifest } = require('../manifest');
    const manifest = createManifest('https://example.test/');
    assert.equal(manifest.id, ADDON_ID);
    assert.equal(manifest.version, ADDON_VERSION);
    assert.equal(manifest.name, 'French-Stream-Full');
    const ourCatalogs = manifest.catalogs.filter(c => c.id.startsWith('fsf-'));
    assert.deepEqual(ourCatalogs.map(c => c.id), ['fsf-movies', 'fsf-series']);
    assert.ok(manifest.catalogs.some(c => c.type === 'movie' && c.id === 'top'), 'catalogues Cinemeta requis');
    assert.equal(manifest.logo, 'https://example.test/logo.png');
    const manifestBuilder = new addonBuilder({ id: 'test.addon', version: '1.0.0', name: 'test', description: 'test', resources: ['stream'], types: ['movie', 'series'], catalogs: [] });
    manifestBuilder.defineStreamHandler(() => ({ streams: [] }));
    assert.deepEqual(manifestBuilder.getInterface().manifest.types, ['movie', 'series']);
    console.log('series-video-id = canonical and legacy episode IDs parsed');
    console.log('stream-pages = duplicate episode pages collapsed to one source page');
    console.log('SELFTEST OK');
    return;
  }
  const SITES = loadSites();
  const movieAdapter = new MovieSeriesAdapter('movies', SITES.movieSeriesSite);
  const discovery = await discoverMovieSeriesBase(SITES, { movies: movieAdapter });
  console.log('=== French-Stream-Full DIAGNOSTIC ===');
  for (const k of ['animeSite', 'movieSeriesSite', 'redirectService']) {
    const s = SITES[k];
    const host = s.baseUrl ? new URL(s.baseUrl).host : '';
    console.log(`- ${k}: ${s.enabled && host ? 'ACTIF ' + host : 'DESACTIVE (' + (s._reason || 'off') + ')'}`);
  }
  console.log(`- découverte: ${discovery.source}${discovery.baseUrl ? ' -> ' + new URL(discovery.baseUrl).host : ' (échec)'}`);
  if (args.query) {
    const isMovie = args.type === 'movie';
    const Ad = isMovie ? MovieSeriesAdapter : AnimeAdapter;
    const key = isMovie ? 'movieSeriesSite' : 'animeSite';
    const cfg = SITES[key];
    if (!cfg.enabled) { console.log(`\n[SKIP] ${key} desactive`); return; }
    const ad = isMovie ? movieAdapter : new Ad('anime', cfg);
    console.log(`\nRecherche "${args.query}" sur ${cfg.baseUrl} ...`);
    try {
      const res = await ad.search(args.query);
      console.log(`${res.length} resultats (top 5) :`);
      for (const r of res.slice(0, 5)) console.log(`  [${score(args.query, r.title).toFixed(2)}] ${r.title} (${r.year || '?'}) -> ${r.url}`);
      if (res[0]) {
        console.log(`\nExtraction ${res[0].url} ...`);
        const d = await ad.extractContent(res[0].url);
        console.log(`  Titre: ${d.title} | type: ${d.type} | episodes: ${d.episodes.length} | sources: ${d.sources.length} | newsId: ${d.newsId}`);
        for (const s of d.sources.slice(0, 4)) {
          const p = await probeStream(s.url).catch(() => ({ status: 0, compatible: false }));
          console.log(`  [${s.host}] ${s.url.slice(0, 80)} -> HTTP ${p.status} compatible-direct=${!!p.compatible} (sinon: lecteur externe)`);
        }
      }
    } catch (e) { console.log('ERREUR:', String(e).slice(0, 500)); }
  }
  console.log('\nLes journaux ne sont pas conservés sur disque.');
})();
