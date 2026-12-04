'use strict';
// Simple LRU cache for stream results, TTL 5 min
const LRU = require('lru-cache');

const cache = new LRU({
  max: 200,
  ttl: 5 * 60 * 1000 // 5 minutes
});

module.exports = {
  get(key) { return cache.get(key); },
  set(key, value) { cache.set(key, value); }
};
