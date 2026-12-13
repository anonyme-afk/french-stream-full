'use strict';

const ADDON_ID = 'org.frenchstreamfull.addon';
const ADDON_VERSION = '2.5.13';
const ADDON_NAME = 'French-Stream-Full';
const DEFAULT_BASE_URL = 'https://french-stream-full.onrender.com';
// Catalogues Cinemeta déclarés à côté des nôtres : l'utilisateur navigue dans
// les fiches officielles (`tt…`) et l'addon ne fait que résoudre leurs flux,
// comme Torrentio. Les nôtres restent en complément (contenu des sites sources).
const CINEMETA_CATALOGS = [
  { type: 'movie', id: 'top', name: 'Cinemeta · Films populaires' },
  { type: 'series', id: 'top', name: 'Cinemeta · Séries populaires' },
  { type: 'movie', id: 'year', name: 'Cinemeta · Films par année', extra: [{ name: 'skip', isRequired: false }, { name: 'genre', isRequired: false }] },
  { type: 'series', id: 'year', name: 'Cinemeta · Séries par année', extra: [{ name: 'skip', isRequired: false }, { name: 'genre', isRequired: false }] },
  { type: 'movie', id: 'imdbRating', name: 'Cinemeta · Mieux notés (films)', extra: [{ name: 'skip', isRequired: false }] },
  { type: 'series', id: 'imdbRating', name: 'Cinemeta · Mieux notés (séries)', extra: [{ name: 'skip', isRequired: false }] }
];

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
      { type: 'series', id: 'fsf-series', name: 'FSF Séries et anime', extra: [{ name: 'search', isRequired: false }] },
      ...CINEMETA_CATALOGS
    ],
    behaviorHints: { configurable: false }
  };
}

module.exports = { ADDON_ID, ADDON_VERSION, ADDON_NAME, DEFAULT_BASE_URL, CINEMETA_CATALOGS, createManifest };
