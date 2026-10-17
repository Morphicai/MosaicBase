import { buildFederation } from '../../../packages/shell/scripts/build-mf.mjs';
import { resolve } from 'node:path';
await buildFederation({ root: resolve(import.meta.dirname, '../federation/auth-test-provider'), name: 'mosaic_auth_test_provider', targets: ['node'],
  exposes: { './provider': './provider.cjs' } });
console.log('Built controlled test-only Auth Provider Node MF');
