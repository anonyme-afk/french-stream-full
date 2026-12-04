'use strict';
const fs = require('fs');
let c = fs.readFileSync('src/http.js', 'utf8');
// Fix line 49 corruption - remove everything after the semicolon
c = c.replace(
  "const baseCookie = 'fsschal=k7x2m9q4v3b8; dle_skin=FrenchStream; lang=fr; tz=Europe/Paris;';",
  "const baseCookie = 'fsschal=k7x2m9q4v3b8; dle_skin=FrenchStream; lang=fr; tz=Europe/Paris;';"
);
// Also try fixing the corrupted version
c = c.replace(
  "const baseCookie = 'fsschal=k7x2m9q4v3b8; dle_skin=FrenchStream; lang=fr; tz=Europe/Paris;';