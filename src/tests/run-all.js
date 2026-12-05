#!/usr/bin/env node
'use strict';

// Suite rapide (`npm test`) : tout passe en quelques secondes.
// La suite du relais contient deux transferts réels de plusieurs dizaines de
// secondes pour vérifier qu'aucun délai global ne coupe un fichier long :
// elle est lancée séparément avec `npm run test:relay`.

const runner = require('./test-runner');

const FAST_SUITES = [
  './test-manifest',
  './test-normalize',
  './test-embed-resolver',
  './test-store-indexer',
  './test-streams',
  './test-http-adapters',
  './test-addon-core',
  './test-search-cache',
  './test-challenge',
  './test-breaker',
  './test-extract'
];

const only = process.argv[2];
const files = only ? [`./${only.replace(/^\.\/|[.]js$/g, '')}`] : FAST_SUITES;

const suites = files.map((path) => require(path));

runner.run(suites.map((register) => async () => {
  await register(runner);
}));
