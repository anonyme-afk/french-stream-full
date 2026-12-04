'use strict';
const fs = require('fs');
let c = fs.readFileSync('stream-proxy.js', 'utf8');

// Fix imports: remove .js extensions
c = c.replace(/'\.\/src\/streams\.js'/g, "'./src/streams'");
c = c.replace(/'\.\/src\/adapters\/movies\.js'/g, "'./src/adapters/movies'");
c = c.replace(/'\.\/src\/adapters\/anime\.js'/g, "'./src/adapters/anime'");

// Remove duplicate import line (discoverMovieSeriesBase, SITES from site-discovery)
c = c.replace(/\nconst \{ discoverMovieSeriesBase, SITES \} = require\('\.\/src\/site-discovery'\);\n/, '\n');

// Remove broken import (parseContentVideoId, pagesForContent, buildStreams from stream-builder)
c = c.replace(/\nconst \{ parseContentVideoId, pagesForContent, buildStreams \} = require\('\.\/src\/stream-builder'\);\n/, '\n');

// Remove stream-cache get/set import and first duplicate getCachedResolution/setCachedResolution
c = c.replace(/\nconst \{ get: streamCacheGet, set: streamCacheSet \} = require\('\.\/src\/stream-cache'\);\n\nfunction getCachedResolution\(id\)\{ return streamCacheGet\(id\); \}\nfunction setCachedResolution\(id,res\)\{ streamCacheSet\(id,res\); \}\n\n\n/, '\n');

// Replace CACHE_TTL_MS with RESOLUTION_CACHE_TTL_MS
c = c.replace('const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes', 'const RESOLUTION_CACHE_TTL_MS = 10 * 60 * 1000;');

fs.writeFileSync('stream-proxy.js', c, 'utf8');
console.log('stream-proxy.js imports fixed');
