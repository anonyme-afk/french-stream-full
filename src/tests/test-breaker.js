'use strict';

// Tests du disjoncteur : une source bloquée ne doit plus être harcelée.
const assert = require('node:assert/strict');
const { createBreaker } = require('../breaker');

module.exports = function (runner) {
  const { test } = runner;

  return runner.suite('Disjoncteur par source', async () => {
    await test('une source saine n’est jamais mise de côté', async () => {
      const b = createBreaker();
      assert.equal(b.isOpen('anime'), false);
      assert.equal(b.remainingMs('anime'), 0);
    });

    await test('un 429 met la source de côté, puis elle revient', async () => {
      let clock = 1000;
      const b = createBreaker({ cooldownMs: 5000, now: () => clock });
      b.open('anime');
      assert.equal(b.isOpen('anime'), true);
      assert.equal(b.remainingMs('anime'), 5000);
      clock += 5001;
      assert.equal(b.isOpen('anime'), false, 'la pause doit expirer d’elle-même');
    });

    await test('les échecs répétés allongent la pause, sans exploser', async () => {
      let clock = 0;
      const b = createBreaker({ cooldownMs: 1000, maxCooldownMs: 8000, now: () => clock });
      const waits = [];
      for (let i = 0; i < 6; i++) { waits.push(b.open('anime')); clock += 1; }
      assert.deepEqual(waits, [1000, 2000, 4000, 8000, 8000, 8000]);
    });

    await test('un succès remet la source à zéro', async () => {
      let clock = 0;
      const b = createBreaker({ cooldownMs: 1000, now: () => clock });
      b.open('anime'); b.open('anime');
      b.close('anime');
      assert.equal(b.isOpen('anime'), false);
      assert.equal(b.open('anime'), 1000, 'le compteur repart de un');
    });

    await test('seules les pannes de débit ou réseau bloquent la source', async () => {
      const b = createBreaker();
      assert.equal(b.isBlockingError(new Error('HTTP 429 recherche anime')), true);
      assert.equal(b.isBlockingError(new Error('Limite de requêtes du site anime')), true);
      assert.equal(b.isBlockingError(new Error('Verification de votre navigateur')), true);
      assert.equal(b.isBlockingError(new Error('HTTP 500 recherche anime')), false);
      assert.equal(b.isBlockingError(new Error('Cannot read properties of undefined')), false);
    });

    await test('l’état expose le temps restant par source', async () => {
      let clock = 0;
      const b = createBreaker({ cooldownMs: 2000, now: () => clock });
      b.open('anime');
      const st = b.status();
      assert.equal(st.anime.remainingMs, 2000);
      assert.equal(st.anime.strikes, 1);
      clock += 2000;
      assert.deepEqual(b.status(), {}, 'une fois la pause finie, l’état est vide');
    });
  });
};
