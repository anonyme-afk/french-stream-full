'use strict';

const assert = require('node:assert/strict');
const { ADDON_ID, ADDON_VERSION, ADDON_NAME, createManifest } = require('../manifest');

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Manifeste et ressources Stremio', async () => {
    await test('ADDON_ID est défini et non vide', () => {
      assert.strictEqual(typeof ADDON_ID, 'string');
      assert.ok(ADDON_ID.length > 0);
    });

    await test('ADDON_VERSION est défini et non vide', () => {
      assert.strictEqual(typeof ADDON_VERSION, 'string');
      assert.ok(ADDON_VERSION.length > 0);
    });

    await test('ADDON_NAME est défini et non vide', () => {
      assert.strictEqual(typeof ADDON_NAME, 'string');
      assert.ok(ADDON_NAME.length > 0);
    });

    await test('createManifest retourne un objet valide avec id, version, name', () => {
      const m = createManifest('https://example.test/');
      assert.strictEqual(m.id, ADDON_ID);
      assert.strictEqual(m.version, ADDON_VERSION);
      assert.strictEqual(m.name, ADDON_NAME);
      assert.ok(m.description);
      assert.ok(m.logo);
    });

    await test('Manifeste déclare les ressources catalog, meta, stream', () => {
      const m = createManifest('https://example.test/');
      assert.deepStrictEqual(m.resources, ['catalog', 'meta', 'stream']);
    });

    await test('Manifeste déclare les types movie et series', () => {
      const m = createManifest('https://example.test/');
      assert.deepStrictEqual(m.types, ['movie', 'series']);
    });

    await test('Manifeste déclare les idPrefixes fsf: et tt:', () => {
      const m = createManifest('https://example.test/');
      assert.deepStrictEqual(m.idPrefixes, ['fsf:', 'tt']);
    });

    await test('Manifeste déclare deux catalogs (films et séries)', () => {
      const m = createManifest('https://example.test/');
      assert.strictEqual(m.catalogs.length, 2);
      assert.strictEqual(m.catalogs[0].id, 'fsf-movies');
      assert.strictEqual(m.catalogs[0].type, 'movie');
      assert.strictEqual(m.catalogs[1].id, 'fsf-series');
      assert.strictEqual(m.catalogs[1].type, 'series');
    });

    await test('Chaque catalog a un extra search non requis', () => {
      const m = createManifest('https://example.test/');
      for (const c of m.catalogs) {
        assert.ok(Array.isArray(c.extra));
        assert.ok(c.extra.some((e) => e.name === 'search' && e.isRequired === false));
      }
    });

    await test('Logo pointe vers l\'origin configurée', () => {
      const m = createManifest('https://mon-addon.onrender.com/');
      assert.strictEqual(m.logo, 'https://mon-addon.onrender.com/logo.png');
    });

    await test('SDK addonBuilder peut builder une interface avec manifest cohérent', () => {
      // Import local : le SDK tire express et router, dont le chargement est
      // lent à froid et inutile aux autres tests de ce fichier.
      const { addonBuilder } = require('stremio-addon-sdk');
      const builder = new addonBuilder({
        id: 'test.addon', version: '1.0.0', name: 'test', description: 'test',
        resources: ['stream'], types: ['movie', 'series'], catalogs: []
      });
      builder.defineStreamHandler(() => ({ streams: [] }));
      const iface = builder.getInterface();
      assert.deepStrictEqual(iface.manifest.types, ['movie', 'series']);
      assert.deepStrictEqual(iface.manifest.resources, ['stream']);
    });
  });
};
