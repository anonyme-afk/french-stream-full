'use strict';
const fs = require('fs');
const c = fs.readFileSync('src/http.js', 'utf8');
const lines = c.split('\n');
for (let i = 47; i < 53 && i < lines.length; i++) {
  console.log(`Line ${i+1}: ${JSON.stringify(lines[i])}`);
}
