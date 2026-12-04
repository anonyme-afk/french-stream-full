'use strict';
// Normalisation FR : casse, accents, espaces, ponctuation. + score de correspondance.
const ACCENT_MAP = {
  'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'å': 'a', 'æ': 'ae', 'ç': 'c',
  'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e', 'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i',
  'ð': 'd', 'ñ': 'n', 'ò': 'o', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o', 'ø': 'o',
  'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u', 'ý': 'y', 'ÿ': 'y', 'ß': 'ss',
  'ğ': 'g', 'ł': 'l', 'ń': 'n', 'ř': 'r', 'ś': 's', 'ş': 's', 'ț': 't', 'ú': 'u',
  'ź': 'z', 'ż': 'z',
  'À': 'a', 'Á': 'a', 'Â': 'a', 'Ã': 'a', 'Ä': 'a', 'Å': 'a', 'Æ': 'ae', 'Ç': 'c',
  'È': 'e', 'É': 'e', 'Ê': 'e', 'Ë': 'e', 'Ì': 'i', 'Í': 'i', 'Î': 'i', 'Ï': 'i',
  'Ð': 'd', 'Ñ': 'n', 'Ò': 'o', 'Ó': 'o', 'Ô': 'o', 'Õ': 'o', 'Ö': 'o', 'Ø': 'o',
  'Ù': 'u', 'Ú': 'u', 'Û': 'u', 'Ü': 'u', 'Ý': 'y', 'Ÿ': 'y',
  'Ğ': 'g', 'Ł': 'l', 'Ń': 'n', 'Ř': 'r', 'Ś': 's', 'Ş': 's', 'Ț': 't', 'Ű': 'u',
  'Ź': 'z', 'Ż': 'z'
};

function stripAccents(s) {
  return String(s).replace(/[àáâãäåæçèéêëìíîïðñòóôõöøùúûüýÿßğłńřśşțźżÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝŸĞŁŃŘŚŞȚŰŹŻ]/g, (ch) => ACCENT_MAP[ch] || ch);
}

function norm(s) {
  return stripAccents((s || '').toLowerCase())
    .replace(/['’`]/g, '')
    .replace(/[^\w\s-]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// Levenshtein simple
function lev(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prev = new Array(n + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= m; i++) {
    let cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  const dist = prev[n];
  return 1 - dist / Math.max(m, n);
}

// Score 0..1 : exact > contient > fuzzy. Annee = bonus/malus fort.
function score(query, candidate, opts = {}) {
  const q = norm(query), c = norm(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  // Les pages de série portent souvent le suffixe "Saison N" :
  // compare le titre de base avant de classer les variantes.
  const candidateBase = c.replace(/\s+(?:saison|season)\s+\d+(?:\s+.*)?$/, '').replace(/[\s\-–—:]+$/, '').trim();
  if (candidateBase === q) return 1;
  let s = 0;
  if (c.startsWith(`${q} `)) s = Math.max(s, 0.82);
  else if (c.includes(` ${q} `)) s = Math.max(s, 0.70);
  if (q.startsWith(`${c} `)) s = Math.max(s, 0.68);
  s = Math.max(s, lev(q, c));
  // Bonus annee
  if (opts.queryYear && opts.candYear) {
    if (String(opts.queryYear) === String(opts.candYear)) s = Math.min(1, s + 0.05);
    else if (Math.abs(Number(opts.queryYear) - Number(opts.candYear)) > 1) s -= 0.3;
  }
  return Math.max(0, Math.min(1, s));
}

// Seuil : on refuse les faux amis (ex. animes aux titres proches)
function isMatch(query, candidate, opts = {}) {
  const baseScore = score(query, candidate, opts);
  // Dynamic threshold: lower for very short queries to allow typos
  let thresh = opts.threshold ?? 0.72;
  if (query.length <= 3) thresh = Math.min(0.65, thresh);
  else if (query.length <= 5) thresh = Math.min(0.68, thresh);
  // Accept match if score above threshold or Levenshtein part strong for short queries
  const fuzzyMatch = query.length <= 6 && score(query, candidate, opts) >= 0.75;
  return baseScore >= thresh || fuzzyMatch;
}

function catalogScore(query, candidate, type, opts = {}) {
  const base = score(query, candidate, opts);
  // À score de titre égal, une fiche saison est un meilleur candidat dans le
  // catalogue des séries qu'un film portant le même titre.
  return type === 'series' && /\b(?:saison|season)\s*\d+\b/i.test(candidate || '') ? base + 0.02 : base;
}

// Parse "Saison 2 Episode 5" / "S02E05" / "Episode 12" / numerotation absolue
function parseSeasonEpisode(text) {
  const t = (text || '');
  let m = t.match(/S0?(\d+)\s*E0?(\d+)/i);
  if (m) return { season: +m[1], episode: +m[2] };
  m = t.match(/saison\s*0?(\d+).*?episode\s*0?(\d+)/i);
  if (m) return { season: +m[1], episode: +m[2] };
  m = t.match(/episode\s*0?(\d+)/i);
  if (m) return { season: 1, episode: +m[1] };
  return { season: 1, episode: null };
}

module.exports = { norm, lev, score, catalogScore, isMatch, parseSeasonEpisode };