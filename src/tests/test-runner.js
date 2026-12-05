'use strict';

// Suite de tests unitaires — French-Stream-Full add-on Stremio
// Exécute tous les tests de non-régression et de contrat Stremio.
// Utilise uniquement node:assert (aucune dépendance externe).

const assert = require('node:assert/strict');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ❌ ${name}: ${e.message}`);
  }
}

async function suite(name, fn) {
  console.log(`\n📦 ${name}`);
  await fn();
}

async function run(suites) {
  for (const suiteFn of suites) await suiteFn();
  summary();
}

function summary() {
  console.log(`\n════════════════════════════════════════════════════════════════════════════════`);
  console.log(`  Résultats : ${passed} réussi(s), ${failed} échec(s)`);
  console.log(`════════════════════════════════════════════════════════════════════════════════`);
  process.exitCode = failed > 0 ? 1 : 0;
}

module.exports = { test, suite, run, summary };
