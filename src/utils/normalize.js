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

const LANGUAGE_ALIASES = new Map([
  ['english', 'en'], ['anglais', 'en'], ['eng', 'en'], ['englishlanguage', 'en'],
  ['french', 'fr'], ['francais', 'fr'], ['français', 'fr'], ['francese', 'fr'], ['frances', 'fr'],
  ['german', 'de'], ['allemand', 'de'], ['deutsch', 'de'],
  ['spanish', 'es'], ['espagnol', 'es'], ['espanol', 'es'],
  ['italian', 'it'], ['italien', 'it'],
  ['portuguese', 'pt'], ['portugais', 'pt'],
  ['japanese', 'ja'], ['japonais', 'ja'],
  ['arabic', 'ar'], ['arabe', 'ar'],
  ['russian', 'ru'], ['russe', 'ru'],
  ['chinese', 'zh'], ['chinois', 'zh'], ['vf', 'fr'], ['vo', 'ja'], ['vostfr', 'ja'], ['vost', 'ja'], ['subbed', 'en'], ['dubbed', 'en'], ['vff', 'fr'], ['truefrench', 'fr'], ['vfq', 'fr'], ['vosteng', 'ja'], ['jap', 'ja'], ['multi', 'multi'], ['multilangue', 'multi'],
  ['jp', 'ja'], ['jpn', 'ja'], ['ita', 'it'], ['esp', 'es'], ['latino', 'es'], ['castellano', 'es'], ['cn', 'zh'], ['ara', 'ar'], ['rus', 'ru'],
  ['dub vf', 'fr'], ['vost', 'ja'], ['vostfr', 'ja'], ['sub espanol', 'es'], ['multi audio', 'en'],
  ['en', 'en'], ['fr', 'fr'], ['de', 'de'], ['es', 'es'], ['it', 'it'], ['pt', 'pt'], ['ja', 'ja'], ['ar', 'ar'], ['ru', 'ru'], ['zh', 'zh'],
  ['jp', 'ja'], ['jpn', 'ja'], ['ita', 'it'], ['esp', 'es'], ['ara', 'ar'], ['rus', 'ru'], ['cn', 'zh'],
  ['cast', 'es']
]);

function searchVariants(query) {
  const original = String(query || '').trim();
  const variants = [original];
  let base = original;
  const suffixPattern = /\s*(?:\[([^\]]{2,24})\]|\(([^)]{2,24})\)|[-–—:]\s*([a-z -]{2,24})|\s+([a-z -]{2,24}))\s*$/i;
  const genericTypeFreeOriginal = base.replace(/\b(?:film|movie|anime|series|s[eé]rie|streaming)\b/gi, '').replace(/\s+/g, ' ').trim();
  if (genericTypeFreeOriginal && norm(genericTypeFreeOriginal) !== norm(base)) variants.push(genericTypeFreeOriginal.toLowerCase());
  const allWords = [...LANGUAGE_ALIASES.keys()].sort((a, b) => b.length - a.length);
  base = base.replace(/\s*\(((?:19|20)\d{2})\)\s*$/i, '').trim();
  if (base !== original) variants.push(base);
  const genericTypeFree = base.replace(/\b(?:film|movie|anime|series|s[eé]rie|streaming)\b/gi, '').replace(/\s+/g, ' ').trim();
  if (genericTypeFree && norm(genericTypeFree) !== norm(base)) variants.push(genericTypeFree);
  for (let i = 0; i < 3; i++) {
    const tail = allWords.find(word => new RegExp(`(?:\\s+|[-–—:]\\s*|\\[|\\()${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\]|\\))?$`, 'i').test(base));
    const match = base.match(suffixPattern);
    const suffix = match?.slice(1).find(Boolean)?.trim() || (tail ? base.slice(base.toLowerCase().lastIndexOf(tail)) : null);
    const language = suffix ? LANGUAGE_ALIASES.get(norm(suffix.replace(/[\[\]()]/g, ''))) : null;
    const isYear = suffix && /^(?:19|20)\d{2}(?:\s*[-–—]\s*(?:19|20)\d{2})?$/.test(suffix);
    const isSeason = suffix && /^(?:saison|season)\s*\d+$/i.test(suffix);
    if (!suffix || (!language && !isYear && !isSeason)) break;
    const cutAt = match?.index ?? base.toLowerCase().lastIndexOf(suffix.toLowerCase());
    base = base.slice(0, cutAt).trim();
    if (!base) break;
    variants.push(base);
    if (language) variants.push(`${base} ${language}`, `${base} [${language}]`, `${base} (${language})`);
  }
  const rawTag = base.match(/\s*\[?(VF|VOSTFR|VOST|VO|FR|EN|DE|ES|IT|PT|JA|JP|AR|RU|ZH|JPN|ITA|ESP|ARA|RUS|CN)\]?\s*$/i)?.[1];
  if (rawTag) {
    base = base.replace(/\s*\[?(?:VF|VOSTFR|VOST|VO|FR|EN|DE|ES|IT|PT|JA|JP|AR|RU|ZH|JPN|ITA|ESP|ARA|RUS|CN)\]?\s*$/i, '').trim();
    variants.push(base);
    const language = LANGUAGE_ALIASES.get(norm(rawTag));
    if (language) variants.push(`${base} ${language}`, `${base} [${language}]`, `${base} (${language})`);
  }
  // Article initial retiré : Stremio envoie « The Super Mario » alors que le
  // site publie « Super Mario ». L'article seul ne suffisait pas (il est
  // géré pour la comparaison, pas pour la requête envoyée au site).
  const withoutArticle = base.replace(/^(?:the|a|an|le|la|les|l|un|une|des)\s+/i, '').trim();
  if (withoutArticle && withoutArticle !== base && withoutArticle.length >= 3) variants.push(withoutArticle);
  // Les sites francophones publient souvent le nom français : « Dawson » pour
  // « Dawson's Creek », « Amélie » pour « Amélie Poulain ». Le premier mot d'un
  // titre anglais est un candidat utile, et le seuil de correspondance décide
  // ensuite s’il est pertinent.
  // Seulement pour un titre anglais à article (« The Big Bang Theory » →
  // « Big ») : sans cette borne, chaque titre coûtait une requête de plus.
  const articleWord = base.match(/^(?:the|a|an)\s+([\w'’]{4,})/i);
  const firstWord = articleWord ? articleWord[1] : null;
  if (firstWord && firstWord.length >= 4 && firstWord.toLowerCase() !== base.toLowerCase()) variants.push(firstWord);
  // Titre possessif (« Dawson's Creek ») : le nom seul est souvent celui publié.
  const possessive = base.match(/^([\w'’]{4,})['’]s\b/i);
  if (possessive) variants.push(possessive[1]);
  // Le possessif anglais ne doit pas séparer deux titres : « Dawson's » est
  // « Dawson » pour le site.
  if (/['’]s\b/.test(base)) variants.push(base.replace(/['’]s\b/gi, '').trim());
  return [...new Set(variants)].filter(value => value.toLowerCase() !== original.toLowerCase() || value === original);
}

function normalizedSearchKey(value) {
  return norm(value).replace(/[^a-z0-9]/g, '');
}

function searchVariantsWithFallback(query) {
  return searchVariants(query);
}

function searchMatch(query, candidate, type, opts = {}) {
  return searchVariants(query).some(variant => isMatch(variant, candidate, opts)) ||
    searchVariants(query).some(variant => {
      const q = normalizedSearchKey(variant);
      const title = normalizedSearchKey(candidate);
      if (q.length < 4 || !title.includes(q)) return false;
      const words = norm(candidate).split(/\s+/).filter(Boolean);
      const queryWords = norm(variant).split(/\s+/).filter(Boolean);
      const isTokenSequence = queryWords.length > 1 && words.some((_, index) => words.slice(index, index + queryWords.length).join('') === queryWords.join(''));
      return (type !== 'movie' || title.startsWith(q) || title.includes(`film${q}`) || title.includes(`${q}film`)) &&
        (title.startsWith(q) || isTokenSequence);
    });
}

function searchScore(query, candidate, type, opts = {}) {
  return Math.max(...searchVariants(query).map(variant => catalogScore(variant, candidate, type, opts)));
}

function searchHasLanguageSuffix(query) {
  const variants = searchVariants(query);
  const languagePattern = /(?:\[[^\]]+\]|\([^)]{2,24}\)|[-–—:]\s*[a-z -]{2,24}|\s+(?:vf|vostfr|vost|vo|fr|en|de|es|it|pt|ja|jp|ar|ru|zh|english|anglais|french|fran(?:cais|çais)|german|allemand|spanish|espagnol))\s*$/i;
  const suffix = query.match(languagePattern)?.[0] || '';
  const rawTag = /\b(?:vff|truefrench|vfq|vosteng|jpn|ita|esp|ara|rus|cn|jp|cast|latino|castellano|multi|multilangue)\b/i.test(suffix);
  return !!suffix && /[a-z]/i.test(suffix) && !/^\s*\((?:19|20)\d{2}\)\s*$/.test(suffix) &&
    (rawTag || /english|anglais|french|fran(?:cais|çais)|german|allemand|spanish|espagnol|vff|truefrench|vfq|vostfr|vosteng|vost|vo|vf|dub|sub|japanese|japonais|italian|italien|portuguese|portugais|arabic|arabe|russian|russe|chinese|chinois|\[(?:en|fr|de|es|it|pt|ja|jp|ar|ru|zh)\]|\((?:en|fr|de|es|it|pt|ja|jp|ar|ru|zh)\)/i.test(suffix)) &&
    variants.some(variant => normalizedSearchKey(variant) !== normalizedSearchKey(query) && norm(variant).length < norm(query).length);
}

// Titre sans son suffixe de saison : sert à regrouper les cartes d'une même
// œuvre traduite (« L'Attaque des Titans - Saison 4 » → « l'attaque des titans »).
function canonicalTitleOf(title) {
  // Coupe au premier séparateur : les cartes d'une même œuvre traduite portent
  // toutes le même titre de base, suivi d'une saison, d'un OAV ou d'un
  // sous-titre (« … - Saison 4 », « … : Les Ailes de la liberté »).
  return String(title || '').split(/\s+[-–—:]\s+/)[0].trim();
}

function bestSearchMatch(query, items, type, opts = {}) {
  // Titre visiblement traduit : aucun mot significatif en commun. Dans ce cas
  // seulement, l'année proche suffit à confirmer, et uniquement s'il n'y a
  // qu'un candidat de cette année-là (sinon on ne peut pas trancher).
  const queryWords = new Set(norm(query).split(/\s+/).filter((w) => w.length > 2));
  // Le mot du site peut être collé à une apostrophe ou un article
  // (« d'Amélie » → « damelie ») : on compare donc aussi par inclusion, sinon
  // la seule correspondance restante (« Poulain ») ne suffisait pas à
  // reconnaître « Le Fabuleux Destin d'Amélie Poulain ».
  const sharesWord = (word) => [...queryWords].some((q) => word === q || word.includes(q) || q.includes(word));
  const translated = (items || []).filter((item) => {
    const words = norm(item.title).split(/\s+/).filter((w) => w.length > 2);
    return !words.some(sharesWord);
  });
  // Une saison par carte : « L'Attaque des Titans - Saison 2/3/4 » donne neuf
  // cartes pour une seule œuvre. Le signal fiable n'est donc pas le nombre de
  // cartes mais le fait qu'elles portent TOUTES le même titre traduit. Deux
  // titres différents sans mot commun restent, eux, indécidables.
  const translatedTitles = new Set(translated.map((i) => norm(canonicalTitleOf(i.title))));
  // Condition de sûreté : les cartes sans mot commun doivent toutes appartenir
  // à la MÊME œuvre (même titre de base). « L'Attaque des Titans - Saison 2 »,
  // « … : Les Ailes de la liberté » et « … - OAVs » forment une seule famille.
  // Deux titres réellement différents, en revanche, restent indécidables.
  const uniqueTranslated = translatedTitles.size === 1 ? translated[0] : null;
  // L'année ne doit pas bloquer une série : Stremio annonce son début (2013)
  // quand les cartes portent chaque saison (2017, 2020, 2023). On exige donc
  // une année cohérente avec AU MOINS une carte, ou l'absence d'années.
  // Sans année de référence, rien ne permet de distinguer une traduction d'une
  // simple homonymie : on refuse plutôt que de deviner.
  const translatedConfirmed = !!uniqueTranslated && !!opts.queryYear && (
    translated.some((i) => i.year && Math.abs(Number(opts.queryYear) - Number(i.year)) <= 1) ||
    translated.some((i) => i.year && Number(opts.queryYear) <= Number(i.year))
  );
  // Toutes les cartes de la même œuvre traduite sont acceptées, pas seulement
  // la première : sans cela on perdrait les autres saisons.
  const translatedFamily = translatedConfirmed
    ? translated.filter((i) => norm(canonicalTitleOf(i.title)) === norm(canonicalTitleOf(uniqueTranslated.title)))
    : [];
  const inTranslatedFamily = (item) => translatedFamily.includes(item);

  return searchVariants(query).map(variant => {
    const matches = (items || []).filter(item => {
      const base = { ...opts, candYear: item.year };
      if (inTranslatedFamily(item)) {
        return searchMatch(variant, item.title, type, { ...base, translatedCandidate: true });
      }
      return searchMatch(variant, item.title, type, base);
    });
    return matches.map(item => {
      const base = { ...opts, candYear: item.year };
      const isTranslated = inTranslatedFamily(item);
      const s = catalogScore(variant, item.title, type, base);
      // Un titre traduit confirmé par l'année passe le seuil sans devenir
      // prioritaire : il reste derrière toute correspondance textuelle.
      // La décision de searchMatch peut venir d un titre long ou d une traduction :
      // on la reflète dans le score pour que le classement reste cohérent.
      const accepted = searchMatch(variant, item.title, type, base);
      const effective = accepted ? Math.max(s, MATCH_THRESHOLD) : s;
      return { item, score: isTranslated ? Math.max(effective, 0.73) : effective, accepted };
    });
  }).flat()
    // searchMatch a déjà appliqué le seuil : sans ce filtre, un titre écarté
    // pour son score trop bas (0.40 pour « El Camino : un film Breaking Bad »
    // cherché comme « Breaking Bad ») réapparaissait quand même dans le
    // catalogue, puis Stremio affichait une fiche sans rapport.
    .filter(({ item, score, accepted }) => accepted || inTranslatedFamily(item) || score >= MATCH_THRESHOLD)
    // Une même fiche peut revenir par plusieurs variantes de la requête
    // (« Dawson's Creek », « Dawson », « Dawson Creek ») : on ne garde que son
    // meilleur score, sinon les doublons occupent les places des vrais candidats.
    .filter((entry, index, all) => all.findIndex((other) => other.item.url === entry.item.url) === index)
    .sort((a, b) => b.score - a.score);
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

// Articles définis et indéfinis qui varient d'un catalogue à l'autre : Stremio
// envoie le titre Cinemeta (« The Matrix », « The Witcher »), le site source
// publie souvent le titre sans article (« Matrix », « Witcher »). Sans ce
// traitement, le score tombait à 0.60 et le candidat était rejeté par le seuil.
const LEADING_ARTICLES = /^(?:the|a|an|le|la|les|lo|los|las|el|il|gli|i|l|un|une|der|die|das|ein|eine|o|os|as|um|uma)\s+/;

function stripLeadingArticle(value) {
  let v = String(value || '');
  for (let i = 0; i < 2; i++) {
    const next = v.replace(LEADING_ARTICLES, '');
    if (next === v) break;
    v = next;
  }
  return v.trim();
}

// Score 0..1 : exact > contient > fuzzy. Annee = bonus/malus fort.
function score(query, candidate, opts = {}) {
  const q = norm(query), c = norm(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  const direct = scoreBare(q, c, opts);
  // L'article ne sert qu'à reconnaître la MÊME œuvre : « The Matrix » et
  // « Matrix ». L'étendre aux préfixes était trop permissif : « The Office »
  // réduit à « office » devenait préfixe de « Office Romance », et une série
  // inconnue passait devant la bonne. Seule l'égalité exacte est acceptée.
  const qNoArticle = stripLeadingArticle(q);
  const cNoArticle = stripLeadingArticle(c);
  if (qNoArticle !== q && qNoArticle && qNoArticle === c) return 1;
  if (cNoArticle !== c && cNoArticle && cNoArticle === q) return 1;
  return direct;
}

function scoreBare(q, c, opts = {}) {
  if (!q || !c) return 0;
  if (q === c) return 1;
  // Les pages de série portent souvent le suffixe "Saison N" :
  // compare le titre de base avant de classer les variantes.
  const candidateBase = c.replace(/\s+(?:saison|season)\s+\d+(?:\s+.*)?$/, '').replace(/[\s\-–—:]+$/, '').trim();
  if (candidateBase === q) return 1;
  // Un site francophone ajoute volontiers son type au titre (« Mario Galaxy, le
  // film », « Sherlock - série ») : sans ce retrait, la requête exacte tombait à
  // 0.70 et le candidat était écarté du seuil.
  const withoutKind = c.replace(/\s*[-–—,:]?\s*(?:le\s+|la\s+|un\s+)?(?:film|movie|s[ée]rie|anime|manga|dessin anim[ée])\s*$/i, '').trim();
  if (withoutKind && withoutKind !== c) {
    const kindScore = scoreBare(q, withoutKind, opts);
    if (kindScore > 0) return Math.min(1, kindScore);
  }
  let s = 0;
  if (c.startsWith(`${q} `)) s = Math.max(s, 0.82);
  else if (c.includes(` ${q} `)) s = Math.max(s, 0.70);
  else if (c.endsWith(` ${q}`) && c.slice(0, -(q.length + 1)).trim().split(/\s+/).length <= 2) s = Math.max(s, 0.85);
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
const MATCH_THRESHOLD = 0.72;

function isMatch(query, candidate, opts = {}) {
  // Un site francophone publie les titres en français : Stremio envoie
  // « The Shawshank Redemption », le site répond « Les Évadés ». Aucun
  // rapprochement de texte n'est possible. Ce cas n'est jamais décidé ici :
  // `bestSearchMatch` vérifie d'abord que le site ne renvoie qu'une seule œuvre
  // traduite, puis pose `translatedCandidate`. Reste alors à écarter les faux
  // amis évidents par la longueur (un titre d'un mot ne traduit pas un titre
  // de quatre) : la décision finale appartient à l'appelant.
  if (opts.translatedCandidate) return true;
  const baseScore = score(query, candidate, opts);
  // Dynamic threshold: lower for very short queries to allow typos
  let thresh = opts.threshold ?? MATCH_THRESHOLD;
  if (query.length <= 3) thresh = Math.min(0.65, thresh);
  else if (query.length <= 5) thresh = Math.min(0.68, thresh);
  // Accept match if score above threshold or Levenshtein part strong for short queries
  const fuzzyMatch = query.length <= 6 && score(query, candidate, opts) >= 0.75;
  // Titre étranger publié en français (« Hereditary » → « Hérédité ») : la
  // comparaison Levenshtein pénalise la terminaison, donc on regarde aussi le
  // préfixe commun, qui est le vrai signal d'une traduction approximative.
  const sharedPrefix = score(query, candidate, opts) < thresh && (() => {
    // Mots de la requête retrouvés, dans l'ordre, à l'intérieur du titre :
    // « Amélie Poulain » dans « Le Fabuleux Destin d'Amélie Poulain ». Les
    // mots du site peuvent être collés à une apostrophe (« damelie »), d'où
    // l'inclusion plutôt que l'égalité.
    const titleWords = norm(candidate).split(/\s+/);
    // Mots vides exclus : « The Matrix » ne doit pas couvrir « A Glitch in
    // the Matrix » simplement parce que « the » y figure aussi.
    const STOP = new Set(['the', 'les', 'des', 'and', 'que', 'pour', 'dans', 'sur', 'avec', 'une', 'aux', 'est', 'pas']);
    const queryWords = norm(query).split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
    if (!queryWords.length) return false;
    let position = 0;
    let exact = 0;
    for (const word of queryWords) {
      const index = titleWords.findIndex((t, i) => i >= position && (t === word || t.includes(word)));
      if (index < 0) {
        // Titre publié dans une autre langue ou mal orthographié (« Hereditary »
        // pour « Hérédité ») : un titre d'un seul mot est accepté si son début
        // ressemble à la requête. Les candidats à plusieurs mots restent exclus,
        // sinon « Matrix » couvrirait « A Glitch in the Matrix ».
        const single = titleWords.filter((w) => w && w.length > 3).length === 1;
        const prefix = titleWords[0] || '';
        let i = 0;
        while (i < word.length && i < prefix.length && word[i] === prefix[i]) i++;
        return single && i / word.length >= 0.6;
      }
      if (titleWords[index] === word) exact++;
      position = index + 1;
    }
    // Une inclusion seule ne suffit pas : « Matrix » est contenu dans
    // « Animatrix ». Il faut au moins un mot identique.
    if (!exact) return false;
    // Requête d un seul mot : il doit ouvrir le titre (« Naruto » pour
    // « Naruto Shippuden »), sinon « Matrix » s accrocherait à n importe quel
    // titre qui le contient (« A Glitch in the Matrix »).
    const firstSignificant = titleWords.find((w) => w && w.length > 2) || "";
    if (queryWords.length === 1) return firstSignificant === queryWords[0];
    // Une simple présence ne suffit pas : « Matrix » est dans « A Glitch in the
    // Matrix ». La couverture se mesure sur les mots significatifs du titre
    // (articles exclus), et il en faut au moins la moitié.
    // Les mots du titre déjà retrouvés comptent pour un : « Amélie Poulain »
    // couvre deux des quatre mots de « Le Fabuleux Destin d Amélie Poulain »,
    // alors que « Breaking Bad » ne couvre que deux des cinq d El Camino, un
    // film qui cite le titre sans en être.
    const significant = titleWords.filter((w) => w && !["le","la","les","un","une","des","the","a","an","of","in","el"].includes(w));
    const covered = queryWords.filter((w) => significant.some((t) => t === w || t.includes(w) || w.includes(t))).length;
    // Stricte moitié, et un mot de la requête doit former le DÉBUT du titre :
    // « Amélie Poulain » (2 mots sur 4, dans « Le Fabuleux Destin d Amélie »)
    // passe, mais « Matrix » n est pas le début de « A Glitch in the Matrix ».
    // El Camino reste toléré : c est un spin-off qui cite le titre.
    // Requête de plusieurs mots : au moins deux mots du titre retrouvés
    // (« Amélie Poulain » → d Amélie + Poulain), et la moitié du titre couverte.
    return covered >= 2 && covered / Math.max(1, significant.length) >= 0.5;
  })();
  return baseScore >= thresh || fuzzyMatch || sharedPrefix;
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

module.exports = { norm, lev, score, catalogScore, isMatch, parseSeasonEpisode, searchVariants, searchVariantsWithFallback, searchMatch, searchScore, bestSearchMatch, searchHasLanguageSuffix };
