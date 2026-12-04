'use strict';
const fs = require('fs');
let c = fs.readFileSync('src/embed-resolver.js', 'utf8');

// Find where resolveEmbed starts - that's where the new content should continue
const resolveIdx = c.indexOf('async function resolveEmbed');
if (resolveIdx < 0) {
  console.log('resolveEmbed not found');
  process.exit(1);
}

// Keep everything from the start up to the blank line before resolveEmbed
// But first, find where the duplicate starts (second occurrence of the comment)
// The correct new content ends at "const log = require('./logger');\n\n"
// Then we need to skip to the resolveEmbed function

const newEnd = c.indexOf('const log = require(\'./logger\');');
const afterNewEnd = c.indexOf('\n', newEnd);
const prefix = c.substring(0, afterNewEnd + 1);
const suffix = c.substring(resolveIdx);

c = prefix + '\n' + suffix;
fs.writeFileSync('src/embed-resolver.js', c, 'utf8');
console.log('embed-resolver.js fixed properly');
