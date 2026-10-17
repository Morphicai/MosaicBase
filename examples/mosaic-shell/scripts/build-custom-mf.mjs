import { buildFederation } from '../../../packages/shell/scripts/build-mf.mjs';
import { resolve } from 'node:path';
await buildFederation({ root: resolve(import.meta.dirname, '..'), name: 'mosaic_example_custom', exposes: { './sdk': './federation/custom-i18n.cjs', './extra': './federation/extra.cjs' } });
