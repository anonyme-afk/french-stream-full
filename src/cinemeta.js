'use strict';

// Catalogues Cinemeta (recherche + navigation).
//
// Pourquoi : Stremio n'affiche que ce que les addons déclarent, et jusqu'ici
// seuls nos catalogues maison existaient. En s'appuyant aussi sur Cinemeta,
// l'utilisateur parcourt les fiches officielles (`tt…`) et notre addon se
// contente de résoudre les flux par-dessus, comme le fait Torrentio.
//
// Cinemeta redirige `v3-cinemeta.strem.io` vers `cinemeta-catalogs.strem.io` :
// on suit la redirection et on ne garde que les champs utiles au catalogue.

const { fetchText } = require('./http');
const log = require('./logger');

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const TIMEOUT_MS = 6000;

// Catalogues officiels exposés : `top` (les plus vus), `year`, `imdbRating`.
// Les identifiants sont ceux de Cinemeta, pas les nôtres.
const CINEMETA_CATALOGS = [
  { type: 'movie', id: 'top', name: 'Cinemeta · Films populaires' },
  { type: 'series', id: 'top', name: 'Cinemeta · Séries populaires' },
  { type: 'movie', id: 'year', name: 'Cinemeta · Films par année' },
  { type: 'series', id: 'year', name: 'Cinemeta · Séries par année' },
  { type: 'movie', id: 'imdbRating', name: 'Cinemeta · Mieux notés (films)' },
  { type: 'series', id: 'imdbRating', name: 'Cinemeta · Mieux notés (séries)' }
];

const CATALOG_IDS = new Set(CINEMETA_CATALOGS.map((c) => `${c.type}/${c.id}`));

function handles(type, id) {
  return CATALOG_IDS.has(`${type}/${id}`);
}

// Les métas Cinemeta portent déjà tout ce que Stremio attend d'une grille ;
// on les renvoie telles quelles, en retirant seulement les champs lourds.
function toCatalogMeta(meta) {
  if (!meta || !meta.id) return null;
  return {
    id: meta.id,
    type: meta.type || (String(meta.id).startsWith('tt') ? 'movie' : undefined),
    name: meta.name || meta.id,
    poster: meta.poster || undefined,
    posterShape: 'poster',
    background: meta.background || undefined,
    description: meta.description || undefined,
    releaseInfo: meta.releaseInfo || undefined,
    imdbRating: meta.imdbRating || undefined
  };
}

async function fetchCatalog({ type, id, search, skip }) {
  if (!handles(type, id)) return [];
  const extra = [];
  if (search) extra.push(`search=${encodeURIComponent(search)}`);
  const offset = Math.max(0, Number(skip) || 0);
  if (offset) extra.push(`skip=${offset}`);
  const suffix = extra.length ? `/${extra.join('&')}` : '';
  const url = `${CINEMETA_BASE}/catalog/${type}/${id}${suffix}.json`;
  try {
    const response = await fetchText(url, { timeout: TIMEOUT_MS, retries: 0 });
    if (!response.ok) return [];
    const body = JSON.parse(response.text);
    return (body.metas || []).map(toCatalogMeta).filter(Boolean);
  } catch (error) {
    // Un catalogue tiers en panne ne doit pas casser la grille : nos propres
    // catalogues sont assemblés séparément.
    log.warn('cinemeta', 'catalog', String(error && error.message ? error.message : error).slice(0, 160), { type, id });
    return [];
  }
}

module.exports = { CINEMETA_CATALOGS, handles, fetchCatalog, toCatalogMeta, CINEMETA_BASE };
