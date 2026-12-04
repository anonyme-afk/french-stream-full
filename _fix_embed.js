'use strict';
const fs = require('fs');
let c = fs.readFileSync('src/embed-resolver.js', 'utf8');

// Replace everything from the start up to (and including) the decodePackedVideo function
// with the simplified import version
const startMarker = "'use strict';";
const endMarker = "function decodePackedVideo(html, baseUrl) {";
const startIdx = c.indexOf(startMarker);
const endIdx = c.indexOf(endMarker);

if (startIdx >= 0 && endIdx > startIdx) {
  // Find the end of decodePackedVideo function (the closing brace at the right level)
  // We need to find where decodePackedVideo ends
  const afterDecodePacked = c.indexOf('\n}\n\n', endIdx);
  const endOfBlock = afterDecodePacked + 3; // include the closing \n}\n
  
  const oldBlock = c.substring(startIdx, endOfBlock);
  const newBlock = `'use strict';

// Résolveur d'embeds réseau léger — inspiré de vidsrc-scraper / movie-web embed-resolver
// Prend une URL de page lecteur (.html) et retourne un lien vidéo brut (.mp4 / .m3u8)
// via requêtes HTTP directes uniquement, sans navigateur. Cible < 500ms.
const { fetchText } = require('./http');
const { decodePackedVideo, extractDirectVideoUrl } = require('./utils/video-extract');
const log = require('./logger');

`;
  
  c = c.split(oldBlock).join(newBlock);
  fs.writeFileSync('src/embed-resolver.js', c, 'utf8');
  console.log('embed-resolver.js fixed');
} else {
  console.log('Could not find markers. startIdx:', startIdx, 'endIdx:', endIdx);
}
