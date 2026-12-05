'use strict';
const fs = require('fs');
const path = require('path');

const SITES_PATH = path.join(__dirname, '..', 'config', 'sites.json');
const DEFAULT_BASE_URL = 'https://french-stream-full.onrender.com';

function cleanUrl(value) {
  return (value || '').trim().replace(/\/+$/, '');
}

function loadSites() {
  let text;
  try {
    text = fs.readFileSync(SITES_PATH, 'utf8');
  } catch (error) {
    throw new Error(`config/sites.json illisible : ${error.message}`);
  }
  text = text.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  const raw = JSON.parse(text);
  for (const key of ['animeSite', 'movieSeriesSite', 'redirectService']) {
    const s = raw[key] || {};
    s.baseUrl = cleanUrl(s.baseUrl);
    // Desactive proprement si URL d'exemple / vide
    if ((!s.baseUrl && !s.discoveryUrl) || /EXEMPLE/i.test(s.baseUrl)) {
      s.enabled = false;
      s._reason = 'URL et source de découverte non configurées (voir config/sites.json)';
    }
    raw[key] = s;
  }
  raw.settings = raw.settings || {};
  return raw;
}

// Origine publique du service : utilisée pour le logo, les liens du relais HLS
// et les URL renvoyées à Stremio. Une seule source de vérité.
function addonBaseUrl() {
  return cleanUrl(process.env.BASE_URL) || DEFAULT_BASE_URL;
}

module.exports = { loadSites, SITES_PATH, addonBaseUrl, BASE_URL: addonBaseUrl(), DEFAULT_BASE_URL };
