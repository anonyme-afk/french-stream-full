'use strict';
// Base DLE optimisée : recherche rapide via /engine/ajax/search.php (POST query+page),
// extraction .search-item > onclick location.href + .search-title + img.
// Timeout réduit + cookie tracking auto + gestion anti-bot.
const { fetchText } = require('../http');
const log = require('../logger');
const { searchVariantsWithFallback, searchHasLanguageSuffix, norm } = require('../utils/normalize');

function decode(s) {
  return (s || '').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\\'/g, "'").trim();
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
    if (!href) return null;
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

  async ajaxSearch(query, retry = true) {
    const url = this.baseUrl + '/engine/ajax/search.php';
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4500);
    try {
      const res = await fetch(url, {
        method: 'POST', signal: ctrl.signal, redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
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
      if (text.includes('Verification de votre navigateur') && retry) {
        this.cookies = extractCookie(text, this.cookies);
        return this.ajaxSearch(query, false);
      }
      return { ok: res.ok, status: res.status, text };
    } catch (e) { clearTimeout(t); throw e; }
  }

  parseSearchItems(html) {
    const out = [];
    // Pattern principal
    const re = /<div class='search-item' onclick="location\.href='([^']+)'"[^>]*>[\s\S]{0,600}?<img src='([^']+)'[^>]*alt='([^']*)'[\s\S]{0,600}?<div class='search-title'>([^<]+)<\/div>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const href = this.abs(m[1]);
      let title = decode(m[4]);
      const ym = title.match(/\((19|20)\d{2}\)\s*$/);
      const year = ym ? +ym[0].replace(/[()]/g, '') : null;
      if (ym) title = title.replace(/\s*\((19|20)\d{2}\)\s*$/, '').trim();
      const poster = this.abs(m[2]);
      if (href && title) out.push({ title: title.slice(0, 150), url: href, poster, year, type: 'series' });
    }
    // Pattern alternatif si pas de résultat
    if (!out.length) {
      const re2 = /location\.href\s*=\s*'([^']+)'[\s\S]{0,400}?(?:search-title|title)[^>]*>([^<]+)</gi;
      let m2;
      while ((m2 = re2.exec(html)) !== null) {
        const href = this.abs(m2[1]);
        const title = decode(m2[2]).trim();
        if (href && title && title.length > 1) out.push({ title: title.slice(0, 150), url: href, poster: null, year: null, type: 'series' });
      }
    }
    return out;
  }

  async search(query) {
    if (!this.baseUrl) await this.ensureBaseUrl();
    if (!this.baseUrl) return [];
    const variants = searchVariantsWithFallback(query);
    const batch = async (variant) => {
      const r = await this.ajaxSearch(variant);
      if (!r.ok) throw new Error('HTTP ' + r.status + ' recherche ' + this.siteKey);
      return { status: r.status, text: r.text, items: this.parseSearchItems(r.text) };
    };
    let response;
    let firstError = null;
    for (const variant of variants.slice(0, searchHasLanguageSuffix(query) ? variants.length : 1)) {
      try {
        log.info(this.siteKey, `Searching "${variant}" on ${this.baseUrl}`);
        response = await batch(variant);
        if (response.items.length) break;
        if (/trop de requêtes|too many requests/i.test(response.text)) break;
      } catch (error) { firstError ||= error; }
    }
    if (!response && firstError) throw firstError;
    const found = new Map((response?.items || []).map(item => [item.url, item]));
    const queryNorm = norm(query).replace(/[^a-z0-9]/g, '');
    return [...found.values()].sort((a, b) => {
      const aTitle = norm(a.title).replace(/[^a-z0-9]/g, '');
      const bTitle = norm(b.title).replace(/[^a-z0-9]/g, '');
      const aExact = aTitle.startsWith(queryNorm) ? 1 : 0;
      const bExact = bTitle.startsWith(queryNorm) ? 1 : 0;
      return bExact - aExact;
    }).slice(0, 20);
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
      const ia = prio.findIndex((p) => a.includes(p));
      const ib = prio.findIndex((p) => b.includes(p));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return keys.map((k) => ({ host: k, url: epEntry[k] })).filter((x) => x.url);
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
