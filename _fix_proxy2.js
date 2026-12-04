'use strict';
const fs = require('fs');
let c = fs.readFileSync('stream-proxy.js', 'utf8');
let changed = false;

// Normalize line endings to \n for processing
c = c.split('\r\n').join('\n');

// Replace .js extensions in require paths
const replacements = [
  ["require('./src/streams.js')", "require('./src/streams')"],
  ["require('./src/adapters/movies.js')", "require('./src/adapters/movies')"],
  ["require('./src/adapters/anime.js')", "require('./src/adapters/anime')"],
];
for (const [oldStr, newStr] of replacements) {
  if (c.includes(oldStr)) {
    c = c.split(oldStr).join(newStr);
    changed = true;
    console.log('Replaced:', oldStr);
  } else {
    console.log('NOT FOUND:', oldStr);
  }
}

// Remove duplicate import line 22
const dup1 = "\nconst { discoverMovieSeriesBase, SITES } = require('./src/site-discovery');\n";
if (c.includes(dup1)) {
  c = c.split(dup1).join('\n');
  changed = true;
  console.log('Removed duplicate site-discovery import');
} else {
  console.log('NOT FOUND duplicate site-discovery import');
}

// Remove broken import line 23
const dup2 = "\nconst { parseContentVideoId, pagesForContent, buildStreams } = require('./src/stream-builder');\n";
if (c.includes(dup2)) {
  c = c.split(dup2).join('\n');
  changed = true;
  console.log('Removed broken stream-builder import');
} else {
  console.log('NOT FOUND broken stream-builder import');
}

// Remove stream-cache get/set import and first duplicate functions
const dup3 = "\nconst { get: streamCacheGet, set: streamCacheSet } = require('./src/stream-cache');\n\nfunction getCachedResolution(id){ return streamCacheGet(id); }\nfunction setCachedResolution(id,res){ streamCacheSet(id,res); }\n\n\n";
if (c.includes(dup3)) {
  c = c.split(dup3).join('\n');
  changed = true;
  console.log('Removed stream-cache import + first duplicate functions');
} else {
  console.log('NOT FOUND stream-cache import + first duplicate functions');
}

// Replace CACHE_TTL_MS with RESOLUTION_CACHE_TTL_MS
if (c.includes('const CACHE_TTL_MS = 10 * 60 * 1000;')) {
  c = c.split('const CACHE_TTL_MS = 10 * 60 * 1000;').join('const RESOLUTION_CACHE_TTL_MS = 10 * 60 * 1000;');
  changed = true;
  console.log('Replaced CACHE_TTL_MS');
} else {
  console.log('NOT FOUND CACHE_TTL_MS');
}

if (changed) {
  fs.writeFileSync('stream-proxy.js', c, 'utf8');
  console.log('stream-proxy.js fixed and saved');
} else {
  console.log('No changes made');
}
