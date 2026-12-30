import { buildOfficialFederation } from '../../shell/scripts/build-mf.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
await buildOfficialFederation({ root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), role: 'auth',
  exposes: target => ({ './sdk': `./dist/federation/${target === 'browser' ? 'browser' : 'node'}.js` }) });
console.log('Built both official Auth browser/Node releases');
