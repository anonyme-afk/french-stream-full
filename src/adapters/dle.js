'use strict';
// Base DLE optimisée : recherche rapide via /engine/ajax/search.php (POST query+page),
// extraction .search-item > onclick location.href + .search-title + img.
// Timeout réduit + cookie tracking auto + gestion anti-bot.
const { fetchText } = require('../http');
const log = require('../logger');
const { norm } = require('../utils/normalize');

function decode(s) {
  return (s || '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\'/g, "'").trim();
}

function extractCookie(html, cookieStore) {
  const m = (html || '').match(/document\.cookie\s*=\s*["']([^"']+)["']/i);
  if (m) {
    const cookie = m[1].split(';')[0];
    if (cookie && !cookieStore.includes(cookie)) {
      cookieStore += cookie + '; ';
    }
  }
  return cookieStore;
}


// Attributs d'une balise HTML, en minuscules. Partagé par les parseurs de
// recherche et de listing : les deux lisent les mêmes cartes DLE.
function tagAttrs(tag) {
  const result = {};
  for (const match of String(tag || '').matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)) {
    result[match[1].toLowerCase()] = decode(match[3]);
  }
  return result;
}

class DleAdapter {
  constructor(siteKey, siteCfg, episodesApi) {
    this.siteKey = siteKey;
    this.cfg = siteCfg;
    this.baseUrl = (siteCfg.baseUrl || '').replace(/\/+$/, '');
    this.episodesApi = episodesApi;
    this._discoveryCache = { url: null, ts: 0 };
    this.cookies = '';
  }
  get enabled() { return !!(this.cfg.enabled && this.baseUrl && !/EXEMPLE/i.test(this.baseUrl)); }


  // Résout dynamiquement baseUrl via discoveryUrl si nécessaire (ex: fstream.net hub)
  async ensureBaseUrl() {
    if (this.baseUrl) return this.baseUrl;
    const now = Date.now();
    if (this._discoveryCache.url && now - this._discoveryCache.ts < 24 * 60 * 60 * 1000) {
      this.baseUrl = this._discoveryCache.url;
      this.cfg.baseUrl = this._discoveryCache.url;
      return this.baseUrl;
    }
    if (!this.cfg.discoveryUrl) return null;
    try {
      const r = await fetchText(this.cfg.discoveryUrl, { timeout: 10000, retries: 0 });
      if (!r.ok || !r.text) return null;
      const html = r.text;
      const baseHost = new URL(this.cfg.discoveryUrl).hostname;
      const links = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>/gi)].map(m => m[1]);
      const candidates = [];
      for (const href of links) {
        try {
          const u = new URL(href, this.cfg.discoveryUrl).href;
          const host = new URL(u).hostname;
          if (host === baseHost) continue;
          if (/facebook|twitter|instagram|youtube|google|paypal|patreon/i.test(host)) continue;
          const score = (/stream|film|french|flix|vod|cinem|watch|play/i.test(u) ? 1 : 0);
          candidates.push({ url: u, score });
        } catch { }
      }
      candidates.sort((a, b) => b.score - a.score);
      if (candidates.length) {
        const discovered = candidates[0].url;
        const clean = discovered.replace(/\/+$/, '');
        this.baseUrl = clean;
        this.cfg.baseUrl = clean;
        this._discoveryCache = { url: clean, ts: now };
        log.info(this.siteKey, 'discovery', 'BaseUrl découvert via ' + this.cfg.discoveryUrl + ' -> ' + clean);
        return clean;
      }
    } catch (e) {
      log.warn(this.siteKey, 'discovery', 'Echec découverte via ' + this.cfg.discoveryUrl, { err: String(e).slice(0, 200) });
    }
    return null;
  }

  abs(href) {
    if (!href || typeof href !== 'string') return null;
    try { return new URL(decode(href), this.baseUrl + '/').href; } catch { return null; }
  }

  adoptResponseBase(responseUrl) {
    try {
      const finalUrl = new URL(responseUrl);
      if (!['http:', 'https:'].includes(finalUrl.protocol)) return;
      const finalBase = finalUrl.origin;
      if (new URL(this.baseUrl).origin === finalBase) return;
      const previousBase = this.baseUrl;
      this.baseUrl = finalBase;
      this.cfg.baseUrl = finalBase;
      log.info(this.siteKey, 'redirect', `Domaine source redirigé : ${previousBase} -> ${finalBase}`);
    } catch {}
  }

  async ajaxSearch(query, retry = true, deadline = Date.now() + 5000) {
    const url = this.baseUrl + '/engine/ajax/search.php';
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Délai de recherche dépassé sur ' + this.siteKey);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), Math.min(4500, remaining));
    try {
      const res = await fetch(url, {
        method: 'POST', signal: ctrl.signal, redirect: 'follow',
        headers: {
          'User-Agent': require('../http').DEFAULT_UA,
          'Accept-Language': 'fr-FR,fr;q=0.9', 'Accept': '*/*',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest', Referer: this.baseUrl + '/',
          'Cookie': this.cookies
        },
        body: 'query=' + encodeURIComponent(query) + '&page=1'
      });
      // fetch suit les redirections HTTP. Adopte la cible avant de résoudre
      // les URL relatives renvoyées dans le HTML de recherche.
      this.adoptResponseBase(res.url);
      const text = await res.text().catch(() => '');
      clearTimeout(t);
      // La recherche est elle aussi protégée par le défi anti-robot : sans le
      // cookie, elle renvoie la page « Verification de votre navigateur » au
      // lieu de résultats, et la recherche paraissait vide.
      if (text.includes('Verification de votre navigateur') && retry) {
        this.cookies = extractCookie(text, this.cookies);
        if (deadline - Date.now() > 250) return this.ajaxSearch(query, false, deadline);
      }
      return { ok: res.ok, status: res.status, text };
    } catch (e) { clearTimeout(t); throw e; }
  }

  // Le site change la forme de ses cartes d'une page à l'autre : tantôt un
  // simple lien, tantôt une carte de série dont les liens vivent dans
  // `data-seasons` (une entrée par saison, sans href sur la carte elle-même).
  // Une carte illisible était jetée silencieusement : « Sherlock » répondait
  // sur le site mais n'apparaissait jamais dans Stremio. Chaque carte rend
  // donc zéro ou plusieurs cibles (une par saison), et plusieurs formes de
  // lien sont acceptées.
  parseSearchItems(html) {
    const source = String(html || '');
    const out = [];
    const seen = new Set();
    const attrs = (tag) => {
      const result = {};
      for (const match of String(tag || '').matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)) result[match[1].toLowerCase()] = decode(match[3]);
      return result;
    };
    const push = (title, url, poster, year) => {
      const absolute = this.abs(url);
      if (!absolute || !title || seen.has(absolute)) return;
      seen.add(absolute);
      out.push({ title: title.slice(0, 150), url: absolute, poster: poster ? this.abs(poster) : null, year: year || null, type: 'series' });
    };
    // Saisons publiées dans un attribut data-seasons (JSON encodé en entités).
    const seasonsOf = (card) => {
      const raw = (card.match(/data-seasons=(['"])([\s\S]*?)\1/i) || [])[2];
      if (!raw) return [];
      try {
        const list = JSON.parse(decode(raw));
        return Array.isArray(list) ? list.filter((s) => s && s.l) : [];
      } catch { return []; }
    };
    const marker = /<div[^>]*class=["'][^"']*search-item[^"']*["'][^>]*>/gi;
    const cards = [];
    let markerMatch;
    while ((markerMatch = marker.exec(source))) cards.push(markerMatch.index);
    const chunks = cards.map((start, index) => source.slice(start, cards[index + 1] ?? source.length));
    if (!chunks.length) {
      const fallback = /location\.href\s*=\s*'([^']+)'[\s\S]{0,800}?(?:search-title|title)[^>]*>([^<]+)</gi;
      for (const match of source.matchAll(fallback)) {
        push(decode(match[2]).trim(), match[1], null, null);
      }
      return out;
    }
    for (let index = 0; index < chunks.length; index++) {
      const card = chunks[index];
      const cardStart = cards[index];
      const openingTag = source.slice(cardStart, source.indexOf('>', cardStart) + 1);
      const openingAttrs = attrs(openingTag);
      const titleTag = card.match(/<(?:div|span)[^>]*class=["'][^"']*(?:search-title|title)[^"']*["'][^>]*>[\s\S]*?<\/(?:div|span)\s*>/i);
      const title = decode((titleTag?.[0] || '').replace(/<[^>]*>/g, ' ')).trim();
      const imageAttrs = attrs((card.match(/<img\b[^>]*>/i) || [])[0]);
      const image = imageAttrs['data-src'] || imageAttrs['data-lazy-src'] || imageAttrs['data-original'] || imageAttrs.src || (imageAttrs.srcset || '').split(',')[0].trim().split(/\s+/)[0];
      const yearMatch = title.match(/\(((?:19|20)\d{2})\)\s*$/)?.[1];
      // Le site suffixe parfois le type dans le titre affiché
      // (« Sherlock - série ») : gardé, il empêche le rapprochement avec la
      // requête Stremio « Sherlock ».
      const cleanTitle = title
        .replace(/\s*\(((?:19|20)\d{2})\)\s*$/, '')
        .replace(/\s*[-–:]\s*(?:s[ée]rie|film|anime|manga|dessin anim[ée])\s*$/i, '')
        .trim();

      // Formes de lien acceptées, de la plus fiable à la plus générale.
      const seasons = seasonsOf(card);
      const onclick = openingAttrs.onclick || '';
      const href = (onclick.match(/location\.href\s*=\s*["']([^"']+)["']/i) || [])[1]
        || (card.match(/<a\b[^>]*href=["']([^"']+)["']/i) || [])[1]
        || openingAttrs['data-href']
        || (card.match(/data-(?:url|link)=["']([^"']+)["']/i) || [])[1];

      if (seasons.length) {
        // Carte de série : une page par saison, le titre portant le numéro
        // quand le site le publie.
        for (const season of seasons) {
          const label = season.n != null ? `${cleanTitle} - Saison ${season.n}` : cleanTitle;
          push(label, season.l, season.p || image, yearMatch ? Number(yearMatch) : null);
        }
        continue;
      }
      push(cleanTitle, href, image, yearMatch ? Number(yearMatch) : null);
    }
    return out;
  }

  // Listing du site : les fiches récentes, telles qu'elles apparaissent sur
  // « /films/ », « /series/ » ou la page d'accueil anime. C'est ce que Stremio
  // demande quand l'utilisateur ouvre le catalogue sans rien taper : sans lui,
  // la grille restait vide et l'add-on semblait mort.
  //
  // Le lien ET le libellé vivent dans la même balise :
  //   <a class="short-poster …" href="/index.php?newsid=15141104" alt="Clayface">
  // Découper le HTML sur les <div> ne fonctionne pas : « short-in »,
  // « short-year » et « short-title » contiennent tous « short » et coupent
  // chaque carte en cinq morceaux, si bien que le lien et son titre finissaient
  // dans deux fragments différents (mesuré : 90 fragments pour 18 fiches).
  parseListing(html) {
    const source = String(html || '');
    const out = [];
    const seen = new Set();
    const anchors = [...source.matchAll(/<a\b[^>]*>/gi)];

    for (let index = 0; index < anchors.length; index++) {
      const anchor = anchors[index];
      const attrs = tagAttrs(anchor[0]);
      const isPoster = /short-poster/i.test(attrs.class || '');
      if (!isPoster && !/newsid=/i.test(attrs.href || '')) continue;

      const url = this.abs(attrs.href);
      if (!url || seen.has(url)) continue;

      // Fenetre de la carte : de cette balise jusqu'a la suivante.
      const stop = anchors[index + 1] ? anchors[index + 1].index : source.length;
      const block = source.slice(anchor.index, Math.min(stop, anchor.index + 4000));

      // Le libelle est porte par l'attribut alt de l'affiche ; le titre
      // visible sert de repli sur les themes qui ne le renseignent pas.
      let title = decode(attrs.alt || '').replace(/\s+affiche\s*$/i, '').trim();
      if (!title) {
        const titleTag = block.match(/<div[^>]*class=["'][^"']*short-title[^"']*["'][^>]*>([\s\S]{1,300}?)<\/div>/i);
        title = decode((titleTag ? titleTag[1] : '').replace(/<[^>]*>/g, ' ')).trim();
      }
      if (!title) continue;

      // L'annee est publiee juste avant l'affiche, dans « short-year ».
      const before = source.slice(Math.max(0, anchor.index - 1200), anchor.index);
      const years = [...before.matchAll(/class=["'][^"']*short-year[^"']*["'][^>]*>[\s\S]{0,160}?((?:19|20)\d{2})/gi)];
      const year = years.length ? years[years.length - 1][1]
        : (title.match(/\(((?:19|20)\d{2})\)\s*$/) || [])[1] || null;

      const img = block.match(/<img\b[^>]*>/i);
      const imageAttrs = tagAttrs(img && img[0]);
      const image = imageAttrs['data-src'] || imageAttrs['data-lazy-src'] || imageAttrs['data-original']
        || imageAttrs.src || (imageAttrs.srcset || '').split(',')[0].trim().split(/\s+/)[0];

      seen.add(url);
      out.push({
        title: title.replace(/\s*\(((?:19|20)\d{2})\)\s*$/, '').slice(0, 150),
        url,
        poster: image ? this.abs(image) : null,
        year: year ? Number(year) : null
      });
    }
    return out;
  }

  // Stremio demande la grille par pages (`extra.skip`), mais le listing n'était
  // lu qu'une fois : la page 1 sur 1344, donc les mêmes 18 titres à chaque
  // défilement, et tout le reste du catalogue invisible. Le site expose sa
  // pagination en `cstart` (20 fiches par page), donc une page Stremio
  // correspond directement à une page du site.
  async browse(type, skip = 0) {
    if (!this.baseUrl) await this.ensureBaseUrl();
    if (!this.baseUrl) return [];
    const path = (this.cfg && this.cfg.listing && this.cfg.listing[type]) || null;
    if (!path) return [];
    const url = this.listingUrl(path, skip);
    const r = await fetchText(url, { site: this.siteKey, timeout: 15000, retries: 0 });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' listing ' + this.siteKey);
    if (/trop de requ|too many requests/i.test(r.text)) throw new Error('Limite de requêtes du site ' + this.siteKey);
    return this.parseListing(r.text).map((item) => ({ ...item, type }));
  }

  // `/films/` est la première page ; au-delà, le site attend
  // `/index.php?cstart=N&do=cat&category=films`.
  listingUrl(path, skip) {
    const offset = Math.max(0, Number(skip) || 0);
    if (!offset) return this.baseUrl + path;
    const category = String(path).replace(/^\/+|\/+$/g, '').split('/')[0] || 'films';
    return `${this.baseUrl}/index.php?cstart=${offset}&do=cat&category=${encodeURIComponent(category)}`;
  }

  async search(query) {
    if (!this.baseUrl) await this.ensureBaseUrl();
    if (!this.baseUrl) return [];
    log.info(this.siteKey, `Searching "${query}" on ${this.baseUrl}`);
    let items = [];
    try {
      const response = await this.ajaxSearch(query);
      if (!response.ok) throw new Error('HTTP ' + response.status + ' recherche ' + this.siteKey);
      if (/trop de requêtes|too many requests/i.test(response.text)) throw new Error('Limite de requêtes du site ' + this.siteKey);
      items = this.parseSearchItems(response.text);
    } catch (error) {
      // Le site peut fermer sa recherche AJAX (403 observé) ou limiter le débit.
      // Le listing, lui, répond encore : on le parcourt et on filtre nous-mêmes
      // au lieu de rendre une recherche vide à l'utilisateur.
      // La vraie barre de recherche du site d'abord (formulaire HTML).
      try {
        const html = await this.htmlSearch(query);
        if (html.ok) {
          const rows = this.parseListing(html.text);
          if (rows.length) return this.rankSearchResults(query, rows);
        }
      } catch { /* on continue avec le listing */ }
      log.warn(this.siteKey, 'search', `AJAX indisponible (${String(error.message).slice(0, 80)}), bascule sur le listing`);
      items = await this.searchByListing(query);
      if (!items.length) throw error;
    }
    return this.rankSearchResults(query, items);
  }

  rankSearchResults(query, items) {
    const found = new Map((items || []).map(item => [item.url, item]));
    const queryNorm = norm(query).replace(/[^a-z0-9]/g, '');
    return [...found.values()].sort((a, b) => {
      const aTitle = norm(a.title).replace(/[^a-z0-9]/g, '');
      const bTitle = norm(b.title).replace(/[^a-z0-9]/g, '');
      const aExact = aTitle.startsWith(queryNorm) ? 1 : 0;
      const bExact = bTitle.startsWith(queryNorm) ? 1 : 0;
      return bExact - aExact;
    }).slice(0, 20);
  }


  // Recherche via la vraie barre de recherche du site : le formulaire HTML
  // poste `do=search&subaction=search&story=…` sur /index.php. L'endpoint AJAX,
  // lui, peut être fermé (403) : ce formulaire reste le chemin fiable.
  async htmlSearch(query) {
    const url = this.baseUrl + '/index.php';
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
      headers: {
        'User-Agent': require('../http').DEFAULT_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept-Language': 'fr-FR,fr;q=0.9',
        Referer: this.baseUrl + '/'
      },
      body: 'do=search&subaction=search&story=' + encodeURIComponent(query)
    });
    const text = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, text };
  }

  // Dernier recours seulement : la vraie barre de recherche du site (htmlSearch)
  // répond normalement, donc ce parcours du listing ne sert qu en cas d échec total.
  // Il est volontairement borné pour ne pas marteler le site.
  //
  // Ancienne raison d être : quand la recherche AJAX du site est fermée (403),
  // l'addon s'appuie sur le listing, qui répond encore. Plutôt que de refaire
  // le parcours à chaque requête, les fiches déjà lues sont gardées en mémoire
  // et l'index s'étend page après page : la première recherche paie quelques
  // pages, les suivantes interrogent un index de plus en plus large.
  async searchByListing(query, { pagesPerSearch = 4, perPage = 20 } = {}) {
    const paths = this.cfg && this.cfg.listing;
    const path = paths && (paths.series || paths.movie);
    if (!path) return [];
    const wanted = norm(query).split(/s+/).filter(Boolean);
    if (!wanted.length) return [];

    if (!this._listingIndex) this._listingIndex = { rows: [], nextPage: 0, exhausted: false };
    const index = this._listingIndex;

    const matches = () => index.rows.filter((row) => {
      const words = norm(row.title).split(/s+/).filter(Boolean);
      if (!words.length) return false;
      // Le premier mot de la requête doit être le DÉBUT du titre : c'est ce
      // qui sépare le film « Dune » de « Ramayana : l'avènement d'une légende ».
      const headOk = words[0] === wanted[0] || words[0].startsWith(wanted[0]);
      const restOk = wanted.slice(1).every((w) => words.some((t) => t === w || t.startsWith(w)));
      return headOk && restOk;
    });

    // L'index se complète par lots bornés : une recherche ne déclenche pas
    // des milliers de requêtes sur le site.
    for (let fetched = 0; fetched < pagesPerSearch && !index.exhausted; fetched++) {
      let rows = [];
      try {
        const r = await fetchText(this.listingUrl(path, index.nextPage * perPage), { site: this.siteKey, timeout: 15000, retries: 0 });
        if (!r.ok) { index.exhausted = true; break; }
        rows = this.parseListing(r.text);
      } catch { break; }
      if (!rows.length) { index.exhausted = true; break; }
      index.rows.push(...rows);
      index.nextPage++;
      if (matches().length >= 10) break;
    }
    return matches().slice(0, 20).map((row) => ({ ...row, type: row.type || 'series' }));
  }
  newsId(pageUrl) {
    const m = String(pageUrl).match(/[?&]newsid=(\d+)|^.*?\/(\d+)-[^/]*\.html/);
    return m ? (m[1] || m[2]) : null;
  }

  async episodesMap(newsId, pageUrl) {
    if (!this.episodesApi) return null;
    const url = this.baseUrl + this.episodesApi + encodeURIComponent(newsId);
    const r = await fetchText(url, { site: this.siteKey, timeout: 6000, retries: 0, headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: pageUrl } });
    if (!r.ok) return null;
    try { return JSON.parse(r.text); } catch { return null; }
  }

  hostsPriority() {
    // Ordre préféré : lecteurs directs connus
    return ['premium', 'fsvid', 'vidzy', 'uqload', 'netu', 'voe', 'filemoon', 'dood', 'luluvid'];
  }

  pickHosts(epEntry) {
    const prio = this.hostsPriority();
    const keys = Object.keys(epEntry || {});
    keys.sort((a, b) => {
      const ia = prio.findIndex((p) => a.toLowerCase().includes(p));
      const ib = prio.findIndex((p) => b.toLowerCase().includes(p));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return keys
      .map((k) => ({ host: k, url: epEntry[k] }))
      // Certaines API renvoient un objet {url, ...} au lieu d'une chaîne :
      // sans ce filtre, une URL non textuelle cassait resolveDirectStream.
      .filter((x) => typeof x.url === 'string' && /^https?:\/\//i.test(x.url));
  }

  // Détecte les lecteurs intégrés via <iframe src="..."> dans le HTML d'une page
  extractIframes(html) {
    const iframes = [];
    const re = /<iframe[^>]+src=["']([^"']+)["'][^>]*>/gi;
    let m;
    while ((m = re.exec(html || '')) !== null) {
      const src = this.abs(m[1]);
      if (src && !iframes.includes(src)) iframes.push(src);
    }
    return iframes;
  }
}

module.exports = { DleAdapter, decode };
