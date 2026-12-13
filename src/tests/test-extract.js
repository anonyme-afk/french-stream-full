'use strict';

// Tests de l'extraction des liens : cas réels rencontrés sur les pages de
// lecteurs, et non-régression sur les chemins relatifs (un lecteur qui publie
// « player.file = "/hls/x.m3u8" » était totalement ignoré avant).
const assert = require('node:assert/strict');
const http = require('node:http');
const { extractDirectVideoUrl, decodePackedVideo, normalizeEscapes } = require('../utils/video-extract');
const { unpack } = require('../stream-packer');
const { resolveDirectStream } = require('../stream-resolver');

const PAGE = 'https://player.test/embed/abc.html';

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Extraction des liens et décodeurs', async () => {
    await test('extrait une URL absolue depuis une clé de configuration', () => {
      assert.equal(extractDirectVideoUrl('<script>file:"https://cdn.test/a.m3u8"</script>'), 'https://cdn.test/a.m3u8');
      assert.equal(extractDirectVideoUrl('<script>"file": "https://cdn.test/b.m3u8"</script>'), 'https://cdn.test/b.m3u8');
      assert.equal(extractDirectVideoUrl('<script>var file = "https://cdn.test/c.mp4";</script>'), 'https://cdn.test/c.mp4');
    });

    await test('résout un chemin relatif avec l’URL de la page', () => {
      // Cas qui échouait entièrement : le lecteur publie un chemin racine.
      assert.equal(
        extractDirectVideoUrl('<script>player.file = "/hls/abc/master.m3u8";</script>', PAGE),
        'https://player.test/hls/abc/master.m3u8'
      );
      assert.equal(
        extractDirectVideoUrl('<script>var o={file:"/stream/a.m3u8"};</script>', PAGE),
        'https://player.test/stream/a.m3u8'
      );
      assert.equal(
        extractDirectVideoUrl('<script>var o={file:"media/b.m3u8"};</script>', PAGE),
        'https://player.test/embed/media/b.m3u8'
      );
    });

    await test('utilise le repli d’origine quand l’URL de page manque', () => {
      assert.equal(
        extractDirectVideoUrl('<script>var o={file:"/hls/x.m3u8"};</script>', null, 'https://cdn.test'),
        'https://cdn.test/hls/x.m3u8'
      );
      // Sans aucune base, un chemin relatif ne peut pas être inventé.
      assert.equal(extractDirectVideoUrl('<script>var o={file:"/hls/x.m3u8"};</script>'), null);
    });

    await test('extrait depuis les balises video, source et iframe', () => {
      assert.equal(extractDirectVideoUrl('<video src="/v.mp4"></video>', PAGE), 'https://player.test/v.mp4');
      assert.equal(extractDirectVideoUrl('<video><source src="/s.m3u8"></video>', PAGE), 'https://player.test/s.m3u8');
      assert.equal(extractDirectVideoUrl('<iframe src="/embed/live.m3u8"></iframe>', PAGE), 'https://player.test/embed/live.m3u8');
    });

    await test('normalise les échappements JSON et JS', () => {
      assert.equal(normalizeEscapes('https:\\u002f\\u002fcdn.test\\u002fa.m3u8'), 'https://cdn.test/a.m3u8');
      assert.equal(normalizeEscapes('https:\\/\\/cdn.test\\/b.m3u8'), 'https://cdn.test/b.m3u8');
      assert.equal(
        extractDirectVideoUrl('{"file":"https:\\/\\/cdn.test\\/episode.m3u8?sig=abc"}'),
        'https://cdn.test/episode.m3u8?sig=abc'
      );
    });

    await test('ne confond pas une variable contenant « hls » avec une clé de lecteur', () => {
      // Cas réel (vidzy) : la page porte d'abord un trailer dans
      // `var _fsvHls = "…"`, puis le vrai lecteur dans `sources:[{src:"…"}]`.
      // Le motif de clé acceptait « hls » sans frontière de mot, donc il
      // capturait le trailer — un extrait de 18 s, ensuite jeté par le filtre
      // « HLS court ». Le film n'avait alors plus aucun flux.
      const page = '<script>var _fsvHls="https://cdn.test/trailer/master.m3u8";'
        + 'var p={sources:[{src:"https://cdn.test/vrai/master.m3u8?t=x"}]};</script>';
      assert.equal(
        extractDirectVideoUrl(page, 'https://player.test/embed/abc.html'),
        'https://cdn.test/vrai/master.m3u8?t=x',
        'le vrai lecteur doit primer sur une variable nommée _fsvHls'
      );
    });

    await test('extrait la source d’un lecteur déclaré sources:[{src:…}]', () => {
      const page = '<script>sources: [{src: "https://cdn.test/a/master.m3u8?tok=1", type:"application/x-mpegURL"}]</script>';
      assert.equal(extractDirectVideoUrl(page, PAGE), 'https://cdn.test/a/master.m3u8?tok=1');
    });

    await test('tous les modules sortants présentent le même User-Agent complet', () => {
      // Cas réel : la playlist d'un lecteur Vidzy répond 200 avec l'User-Agent
      // complet de http.js, et 403 avec la variante tronquée (sans
      // « Gecko/20100101 ») que portaient la sonde, le constructeur de flux et
      // le relais HLS. Le flux était donc trouvé puis rejeté « 403 ».
      const { DEFAULT_UA } = require('../http');
      const probe = require('../probe');
      const builder = require('../stream-builder');
      const relay = require('../stream-relay');
      assert.ok(DEFAULT_UA.length > 80, 'la référence doit être un UA de navigateur complet');
      for (const [nom, mod] of [['probe', probe], ['stream-builder', builder], ['stream-relay', relay]]) {
        const ua = mod.OUTBOUND_UA;
        assert.ok(ua, `${nom} doit exposer son User-Agent sortant`);
        assert.equal(ua, DEFAULT_UA, `${nom} doit utiliser exactement l’User-Agent de http.js`);
      }
    });

    await test('ne renvoie rien sur une page sans média', () => {
      assert.equal(extractDirectVideoUrl('<script>var x = 42;</script>', PAGE), null);
      assert.equal(extractDirectVideoUrl('', PAGE), null);
    });

    await test('décode le PACKER sur ses variantes réelles', () => {
      const six = `eval(function(p,a,c,k,e,d){return p}('0',10,1,'https://cdn.test/a.m3u8'.split('|'),0,{}))`;
      const sept = `eval(function(p,a,c,k,e,r){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('0',10,1,'https://cdn.test/b.m3u8'.split('|'),0,{}))`;
      const renomme = `eval(function(A,B,C,D,E,F){return A}('0',10,1,'https://cdn.test/c.m3u8'.split('|'),0,{}))`;
      assert.equal(unpack(six), 'https://cdn.test/a.m3u8');
      assert.equal(unpack(sept), 'https://cdn.test/b.m3u8');
      assert.equal(unpack(renomme), 'https://cdn.test/c.m3u8');
    });

    await test('décode un index base62 et une table trouée', () => {
      // Les valeurs doivent éviter les jetons du packer elles-mêmes, sinon la
      // substitution suivante les réécrirait (même comportement que le vrai
      // P.A.C.K.E.R., le test utilise donc des libellés neutres).
      const table = Array.from({ length: 62 }, (_, i) => (i === 61 ? 'MEDIA' : `VAL${i}`)).join('|');
      assert.equal(unpack(`eval(function(p,a,c,k,e,d){return p}('Z',62,62,'${table}'.split('|'),0,{}))`), 'MEDIA');
      assert.equal(unpack(`eval(function(p,a,c,k,e,d){return p}('0 1 2',10,3,'un||trois'.split('|'),0,{}))`), 'un 1 trois');
    });

    await test('décode un bloc volumineux (les pages réelles dépassent 200 Ko)', () => {
      const pad = 'x'.repeat(250000);
      const block = `eval(function(p,a,c,k,e,d){return p}('var f=0;${pad}',10,1,'https://cdn.test/big.m3u8'.split('|'),0,{}))`;
      assert.equal(decodePackedVideo(block), 'https://cdn.test/big.m3u8');
    });

    await test('décode un bloc PACKER qui contient des parenthèses dans ses chaînes', () => {
      // Cas réel (fsvid) : la charge utile embarque du HTML et du JS entre
      // quotes, avec des « ) » dedans. Une borne non gloutonne coupait le bloc
      // au premier « )) » venu, donc plus rien n'était décodé.
      const payload = `var a=videojs(\\'v\\',{x:function(){return (1)} });var src=\"https://cdn.test/inner.m3u8\";`;
      const block = `eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}('${payload}',10,1,'https://cdn.test/inner.m3u8'.split('|'),0,{}))`;
      assert.equal(decodePackedVideo(block), 'https://cdn.test/inner.m3u8');
    });

    await test('refuse un bloc PACKER illisible sans lever', () => {
      assert.equal(unpack('rien à décoder'), null);
      assert.equal(unpack('eval(function(p,a,c,k,e,d){return p}(pas des arguments))'), null);
      assert.equal(decodePackedVideo('<script>var x=1;</script>'), null);
    });

    await test('resolveDirectStream enchaîne page → URL relative → flux HLS', async () => {
      const server = http.createServer((req, res) => {
        if (req.url === '/embed/abc.html') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          return res.end('<script>player.file = "/hls/vid/master.m3u8";</script>');
        }
        if (req.url === '/hls/vid/master.m3u8') {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          return res.end('#EXTM3U\n#EXTINF:600.0,\nseg1.ts\n#EXT-X-ENDLIST');
        }
        res.writeHead(404); res.end();
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const base = `http://127.0.0.1:${server.address().port}`;
      try {
        const result = await resolveDirectStream(`${base}/embed/abc.html`, `${base}/`);
        assert.ok(result, 'un flux aurait dû être extrait');
        assert.equal(result.url, `${base}/hls/vid/master.m3u8`);
        assert.equal(result.streamType, 'hls');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    await test('resolveDirectStream ne refait pas de requête sur un média direct', async () => {
      const result = await resolveDirectStream('https://cdn.test/deja-direct.mp4', 'https://page.test/');
      assert.equal(result.url, 'https://cdn.test/deja-direct.mp4');
      assert.equal(result.streamType, 'mp4');
    });
  });
};
