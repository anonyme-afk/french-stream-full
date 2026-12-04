'use strict';
// Point d'entrée modulaire du pipeline de flux Stremio.
// Les responsabilités sont séparées dans des fichiers dédiés :
//   src/stream-packer.js      — unpacker P.A.C.K.E.R.
//   src/stream-resolver.js    — résolution directe des flux (uqload, fsvid, vidzy, générique)
//   src/stream-builder.js     — construction des objets Stremio (buildStreams)

const packer = require('./stream-packer');
const resolver = require('./stream-resolver');
const builder = require('./stream-builder');

module.exports = {
  // Re-exports du packer
  unpack: packer.unpack,

  // Re-exports du résolveur
  resolveDirectStream: resolver.resolveDirectStream,
  extractDirectVideoUrl: resolver.extractDirectVideoUrl,
  decodePackedVideo: resolver.decodePackedVideo,
  decodeFsvid: resolver.decodeFsvid,
  decodeUqload: resolver.decodeUqload,

  // Re-exports du constructeur
  buildStreams: builder.buildStreams,
  streamCacheKey: builder.streamCacheKey,
  parseContentVideoId: builder.parseContentVideoId,
  uniqueContentPages: builder.uniqueContentPages,
};
