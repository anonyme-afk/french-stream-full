'use strict';

const ADDON_ID = 'org.frenchstreamfull.addon';
const ADDON_VERSION = '2.5.12';
const ADDON_NAME = 'French-Stream-Full';
const DEFAULT_BASE_URL = 'https://french-stream-full.onrender.com';

function createManifest(baseUrl = DEFAULT_BASE_URL) {
  const origin = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const logo = `${origin}/logo.png`;
  return {
    id: ADDON_ID,
    version: ADDON_VERSION,
    name: ADDON_NAME,
    description: 'Films, séries et anime en VF/VOSTFR — catalogues French-Stream et French-Manga.',
    logo,
    background: logo,
    resources: ['catalog', 'meta', 'stream'],
    types: ['movie', 'series'],
    // 'fsf:' couvre les fiches indexées, 'tt' les identifiants Cinemeta.
    idPrefixes: ['fsf:', 'tt'],
    catalogs: [
      { type: 'movie', id: 'fsf-movies', name: 'FSF Films', extra: [{ name: 'search', isRequired: false }] },
      { type: 'series', id: 'fsf-series', name: 'FSF Séries et anime', extra: [{ name: 'search', isRequired: false }] }
    ],
    behaviorHints: { configurable: false }
  };
}

module.exports = { ADDON_ID, ADDON_VERSION, ADDON_NAME, DEFAULT_BASE_URL, createManifest };
