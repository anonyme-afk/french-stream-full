'use strict';

const assert = require('node:assert/strict');
const { resolveEmbed } = require('../embed-resolver');

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Résolveur d\'embeds (embed-resolver)', async () => {
    await test('module exporte resolveEmbed comme fonction', () => {
      assert.strictEqual(typeof resolveEmbed, 'function');
    });

    await test('resolveEmbed retourne null sur URL invalide (gestion gracieuse)', async () => {
      const r = await resolveEmbed('http://127.0.0.1:1/page.html', { timeout: 1000 });
      assert.strictEqual(r, null);
    });

    await test('resolveEmbed avec timeout très court ne bloque pas indéfiniment', async () => {
      const start = Date.now();
      const r = await resolveEmbed('http://127.0.0.1:1/page.html', { timeout: 500 });
      const elapsed = Date.now() - start;
      assert.ok(elapsed < 5000, `n'a pas respecté le timeout: ${elapsed}ms`);
      assert.strictEqual(r, null);
    });
  });
};
