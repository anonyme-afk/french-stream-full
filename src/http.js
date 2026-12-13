'use strict';
// Client HTTP : timeouts courts, concurrence bornée, cookies par hôte.
const log = require('./logger');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Plafond de requêtes sortantes simultanées. Une fiche annonce souvent 20 sources
// et les lecteurs HLS répondent lentement : à 8, les requêtes attendaient leur tour
// et une fiche dépassait 25 s. Chaque hôte n'en reçoit jamais qu'une poignée
// (les pages sont indexées par hôte dans le bocal de cookies), donc 16 reste sain.
const MAX_CONCURRENT = 16;
let active = 0;
const queue = [];

function acquireSlot() {
  if (active < MAX_CONCURRENT) { active++; return Promise.resolve(); }
  return new Promise((resolve) => queue.push(resolve));
}

function releaseSlot() {
  active--;
  if (queue.length) { active++; queue.shift()(); }
}

// ─── Cookies ────────────────────────────────────────────────────────────────
// Un seul bocal par hôte, borné en taille, et jamais envoyé à un domaine tiers :
// les anciennes versions joignaient un cookie maison à toutes les requêtes,
// y compris vers Cinemeta.
const cookieJar = new Map();
const MAX_COOKIE_HOSTS = 64;
const MAX_COOKIE_LENGTH = 4000;

function jarGet(host) { return cookieJar.get(host) || ''; }

function jarSet(host, setCookies) {
  if (!setCookies || !host) return;
  const arr = Array.isArray(setCookies) ? setCookies : [setCookies];
  let cur = jarGet(host);
  for (const sc of arr) {
    const kv = String(sc).split(';')[0].trim();
    if (!kv || !kv.includes('=')) continue;
    const name = kv.split('=')[0];
    const parts = cur.split(';').map((s) => s.trim()).filter(Boolean).filter((s) => !s.startsWith(name + '='));
    parts.push(kv);
    cur = parts.join('; ');
  }
  if (cur.length > MAX_COOKIE_LENGTH) cur = cur.slice(0, MAX_COOKIE_LENGTH);
  if (!cookieJar.has(host) && cookieJar.size >= MAX_COOKIE_HOSTS) {
    cookieJar.delete(cookieJar.keys().next().value);
  }
  cookieJar.set(host, cur);
}

function hostOf(url) { try { return new URL(url).hostname; } catch { return ''; } }

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Cookies d'amorçage du moteur des sites sources. Ils ne partent que vers les
// sites de contenu : les envoyer à Cinemeta (ou à tout autre service tiers)
// n'apportait rien et révélait l'empreinte de l'add-on à un tiers.
const SOURCE_COOKIES = 'dle_skin=FrenchStream; lang=fr; tz=Europe/Paris';
const THIRD_PARTY_HOSTS = /(?:^|\.)(?:strem\.io|stremio\.com|imdb\.com|tmdb\.org|trakt\.tv)$/i;

function sourceCookiesFor(host) {
  return host && !THIRD_PARTY_HOSTS.test(host) ? SOURCE_COOKIES : '';
}

// Défi anti-robot des sites sources.
// Sans le cookie `fsschal`, une page de détail répond « Verification de votre
// navigateur… » au lieu de la fiche. Les extracteurs n'y trouvent ni
// `#film-data` ni `#serie-config` : `detectContentType` renvoyait null et
// chaque candidat de recherche était jeté. Le site n'attend qu'un cookie posé
// côté client, donc une seule nouvelle tentative suffit, et le cookie reste
// dans le bocal par hôte pour les requêtes suivantes.
const CHALLENGE_MARKER = /Verification de votre navigateur|Protection anti-robot/i;

function isChallenge(text) {
  return CHALLENGE_MARKER.test(String(text || ''));
}

// Le défi pose son cookie via `document.cookie = "nom=valeur; path=/; …"`.
// On ne garde que la paire nom=valeur : les attributs ne sont pas des cookies.
function challengeCookie(html) {
  const m = String(html || '').match(/document\.cookie\s*=\s*["']([^"']+)["']/i);
  if (!m) return null;
  const pair = m[1].split(';')[0].trim();
  return pair.includes('=') ? pair : null;
}

async function fetchText(url, opts = {}) {
  const timeout = opts.timeout || 7000;
  const retries = opts.retries ?? 1;
  let lastErr = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    await acquireSlot();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const host = hostOf(url);
      const jar = jarGet(host);
      const explicitCookie = (opts.headers && opts.headers.Cookie) || '';
      const cookie = [sourceCookiesFor(host), jar, explicitCookie].filter(Boolean).join('; ');
      const res = await fetch(url, {
        method: opts.method || 'GET',
        body: opts.body,
        signal: ctrl.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': DEFAULT_UA,
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          ...(cookie ? { Cookie: cookie } : {}),
          ...(opts.headers || {})
        }
      });
      try {
        const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : res.headers.get('set-cookie');
        if (sc) jarSet(host, sc);
      } catch { /* en-têtes de cookies illisibles */ }

      // Le délai doit couvrir la lecture du corps, pas seulement les en-têtes.
      const text = await res.text();

      // Une seule nouvelle tentative, et seulement si le défi fournit un
      // cookie : sans cookie, redemander la page donnerait le même défi.
      if (opts.resolveChallenge !== false && attempt === 0 && retries >= 0 && isChallenge(text)) {
        const pair = challengeCookie(text);
        if (pair) {
          jarSet(host, pair);
          clearTimeout(timer);
          releaseSlot();
          return fetchText(url, { ...opts, resolveChallenge: false, retries: 0 });
        }
      }

      return { status: res.status, url: res.url, text, headers: res.headers, ok: res.ok };
    } catch (e) {
      lastErr = e;
      // Un timeout n'est pas un incident passager : réessayer une page qui n'a
      // pas répondu en 10 s refaisait 10 s d'attente pour rien, et une fiche
      // avec huit sources dépassait la demi-minute. Seules les erreurs
      // immédiates (connexion refusée, réseau) méritent un second essai.
      const timedOut = e && (e.name === 'AbortError' || e.name === 'TimeoutError');
      if (attempt < retries && !timedOut) await sleep(400 * (attempt + 1));
    } finally {
      clearTimeout(timer);
      releaseSlot();
    }
  }
  throw lastErr;
}

async function headCheck(url, timeout, referer) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout || 4000);
  try {
    let fallbackReferer = '';
    try { fallbackReferer = `${new URL(url).origin}/`; } catch { fallbackReferer = ''; }
    const headers = { 'User-Agent': DEFAULT_UA };
    if (referer || fallbackReferer) headers.Referer = referer || fallbackReferer;
    const res = await fetch(url, { method: 'HEAD', signal: ctrl.signal, redirect: 'follow', headers });
    const contentLength = res.headers.get('content-length');
    return {
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get('content-type'),
      contentLength: contentLength ? parseInt(contentLength, 10) : null,
      finalUrl: res.url
    };
  } catch (e) {
    return { ok: false, status: 0, contentType: null, contentLength: null, finalUrl: url, error: String(e).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fetchText, headCheck, sleep, DEFAULT_UA };
