import { buildOfficialFederation } from '../../shell/scripts/build-mf.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
await buildOfficialFederation({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), role: 'content', exposes: {
  './sdk': './dist/federation/i18n.js', './site': './dist/federation/site.js', './articles': './dist/federation/articles.js', './dynamic': './dist/federation/dynamic.js',
  './entries': './dist/federation/entries.js',
} });
console.log('Built both official public content and translation browser/Node releases');
