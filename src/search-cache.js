'use strict';

// Cache de recherche par requête (texte + type).
//
// Pourquoi ce module existe : `config/sites.json` annonce depuis toujours
// `cacheSearchMinutes: 60`, mais aucune recherche n'était mémorisée. Une seule
// recherche Stremio déclenche une dizaine de requêtes (une recherche par site,
// puis une requête de détection de type par candidat). Les sites sources
// répondent HTTP 429 à partir d'une poignée de requêtes rapprochées, et
// servent alors une page « Verification de votre navigateur » que les
// extracteurs ne savent pas lire : la recherche revenait vide et le restait.
//
// Trois propriétés, chacune couverte par src/tests/test-search-cache.js :
//   1. deux appels identiques rapprochés ne font qu'un aller-retour réseau ;
//   2. deux appels simultanés partagent la requête en vol (pas de rafale) ;
//   3. une panne sert le dernier résultat connu plutôt qu'une liste vide.

const MAX_ENTRIES = 500;

function createSearchCache({ ttlMs = 60 * 60 * 1000, maxEntries = MAX_ENTRIES } = {}) {
  const entries = new Map();
  const inFlight = new Map();

  function readFresh(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    if (Date.now() - entry.ts < ttlMs) return { value: entry.value, fresh: true };
    return { value: entry.value, fresh: false };
  }

  function remember(key, value) {
    // Une liste vide n'est pas un résultat : la conserver figerait une
    // recherche le temps que les sites sources reviennent.
    if (!Array.isArray(value) || value.length === 0) return;
    if (!entries.has(key) && entries.size >= maxEntries) {
      entries.delete(entries.keys().next().value);
    }
    entries.set(key, { value, ts: Date.now() });
  }

  async function run(key, producer) {
    const cached = readFresh(key);
    if (cached && cached.fresh) return cached.value;

    const pending = inFlight.get(key);
    if (pending) return pending;

    const promise = (async () => {
      try {
        const value = await producer();
        remember(key, value);
        return value;
      } catch (error) {
        // Un site en 429 ne doit pas transformer une recherche connue en
        // écran vide : le dernier résultat valide reste servi.
        if (cached) return cached.value;
        throw error;
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, promise);
    return promise;
  }

  return {
    run,
    // Exposition pour les tests et le diagnostic.
    get size() { return entries.size; },
    peek(key) {
      const entry = entries.get(key);
      return entry ? entry.value : null;
    },
    clear() { entries.clear(); inFlight.clear(); }
  };
}

module.exports = { createSearchCache };
