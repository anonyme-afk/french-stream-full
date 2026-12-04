#!/usr/bin/env node
'use strict';

const runner = require('./test-runner');
require('./test-manifest')(runner);
require('./test-normalize')(runner);
require('./test-embed-resolver')(runner);
require('./test-store-indexer')(runner);
require('./test-streams')(runner);
require('./test-http-adapters')(runner);
runner.summary();
