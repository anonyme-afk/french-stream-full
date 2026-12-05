#!/usr/bin/env node
'use strict';

// Lance toutes les suites : `node src/tests/run-all.js`.
// Chaque fichier de test exporte une fonction qui enregistre ses cas.
const runner = require('./test-runner');

const suites = [
  './test-manifest',
  './test-normalize',
  './test-embed-resolver',
  './test-store-indexer',
  './test-streams',
  './test-http-adapters',
  './test-addon-core'
].map((path) => require(path));

runner.run(suites.map((register) => async () => {
  await register(runner);
}));
