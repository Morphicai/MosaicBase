import { buildFederation } from '../../shell/scripts/build-mf.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
await buildFederation({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), name: 'mosaic_i18n', exposes: {
  './sdk': './dist/federation/i18n.js', './site': './dist/federation/site.js', './articles': './dist/federation/articles.js', './dynamic': './dist/federation/dynamic.js',
  './entries': './dist/federation/entries.js',
} });
console.log('Built public content and translation browser/Node MF');
