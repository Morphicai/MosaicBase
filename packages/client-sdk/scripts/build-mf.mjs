import { buildFederation } from '../../shell/scripts/build-mf.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
await buildFederation({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), name: 'mosaic_i18n', exposes: { './sdk': './dist/federation/i18n.js' } });
console.log('Built real I18nSDK browser/Node MF');
