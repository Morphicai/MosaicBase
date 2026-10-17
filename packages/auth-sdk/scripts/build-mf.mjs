import { buildFederation } from '../../shell/scripts/build-mf.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
await buildFederation({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), name: 'mosaic_auth',
  exposes: target => ({ './sdk': `./dist/federation/${target === 'browser' ? 'browser' : 'node'}.js` }) });
console.log('Built platform Auth browser/Node MF');
