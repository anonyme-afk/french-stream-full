'use strict';
const fs = require('fs');
let c = fs.readFileSync('src/stream-resolver.js', 'utf8');

// Replace lines 6-63 (the old decodePackedVideo + extractDirectVideoUrl + import)
// with new simplified imports
const oldBlock = c.substring(
  c.indexOf("const { fetchText } = require('./http');"),
  c.indexOf("function decodeFsvid")
);

const newBlock = `const { fetchText } = require('./http');
const { decodePackedVideo, extractDirectVideoUrl } = require('./utils/video-extract');

`;

if (oldBlock) {
  c = c.split(oldBlock).join(newBlock);
  fs.writeFileSync('src/stream-resolver.js', c, 'utf8');
  console.log('stream-resolver.js fixed');
} else {
  console.log('Could not find old block');
  // Debug
  const idx1 = c.indexOf("const { fetchText }");
  const idx2 = c.indexOf("function decodeFsvid");
  console.log('idx1:', idx1, 'idx2:', idx2);
}
