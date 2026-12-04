'use strict';
const fs = require('fs');
let c = fs.readFileSync('src/http.js', 'utf8');
const lines = c.split('\n');
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes("baseCookie = 'fsschal")) {
    const semiIdx = lines[i].indexOf("Europe/Paris;';");
    if (semiIdx >= 0) {
      lines[i] = lines[i].substring(0, semiIdx + "Europe/Paris;';".length);
    }
    console.log('Fixed line', i + 1, ':', JSON.stringify(lines[i]));
  }
}
c = lines.join('\n');
fs.writeFileSync('src/http.js', c, 'utf8');
console.log('http.js fixed');
