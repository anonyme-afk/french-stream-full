'use strict';

// Disjoncteur par source.
//
// Constat : quand une source répond 429, elle reste bloquée plusieurs minutes,
// et chaque nouvelle recherche repartait aussitôt à l'assaut. Les requêtes
// refusées comptaient dans le quota, donc l'addon entretenait lui-même son
// propre blocage. Une source en échec est maintenant mise de côté un moment :
// les recherches suivantes obtiennent la réponse de l'autre source tout de
// suite, au lieu d'attendre un délai qui n'aboutit pas.
//
// Couvert par src/tests/test-breaker.js.

const DEFAULT_COOLDOWN_MS = 60 * 1000;
const MAX_COOLDOWN_MS = 10 * 60 * 1000;

function createBreaker({ cooldownMs = DEFAULT_COOLDOWN_MS, maxCooldownMs = MAX_COOLDOWN_MS, now = Date.now } = {}) {
  const state = new Map();

  // Un 429 mérite une pause ; une erreur réseau passagère aussi ; une erreur
  // de programmation ne doit pas masquer la source pendant des minutes.
  function isBlockingError(error) {
    const text = String((error && error.message) || error || '');
    // Un timeout est aussi une panne de la source : sans lui, quatre lecteurs
    // morts sur une fiche faisaient attendre leur délai complet à chaque fois.
    return /HTTP 429|Limite de requêtes|trop de requêtes|too many requests|Verification de votre navigateur|aborted|TimeoutError|timed? ?out|ETIMEDOUT|ENOTFOUND|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed/i.test(text);
  }

  function open(key) {
    const current = state.get(key) || { openUntil: 0, strikes: 0 };
    const strikes = Math.min(current.strikes + 1, 4);
    const wait = Math.min(cooldownMs * 2 ** (strikes - 1), maxCooldownMs);
    state.set(key, { openUntil: now() + wait, strikes, lastOpenAt: now(), wait });
    return wait;
  }

  function close(key) {
    state.delete(key);
  }

  function isOpen(key) {
    const entry = state.get(key);
    if (!entry) return false;
    if (now() >= entry.openUntil) return false;
    return true;
  }

  function remainingMs(key) {
    const entry = state.get(key);
    if (!entry) return 0;
    return Math.max(0, entry.openUntil - now());
  }

  function status() {
    const out = {};
    for (const [key, entry] of state.entries()) {
      const left = Math.max(0, entry.openUntil - now());
      if (left > 0) out[key] = { remainingMs: left, strikes: entry.strikes };
    }
    return out;
  }

  return { isOpen, open, close, isBlockingError, remainingMs, status };
}

module.exports = { createBreaker, DEFAULT_COOLDOWN_MS, MAX_COOLDOWN_MS };
