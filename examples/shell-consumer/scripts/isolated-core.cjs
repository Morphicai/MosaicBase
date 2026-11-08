// Reuse the real AppModule/guards/migrations with the existing isolated test host.
// Only config-file loading is disabled: private checkout .env files are never read.
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../..');
const requireCore = createRequire(path.join(root, 'packages/optimus-api/package.json'));
const { ConfigModule } = requireCore('@nestjs/config');
const original = ConfigModule.forRoot;
ConfigModule.forRoot = function (options) { return original.call(this, { ...options, ignoreEnvFile: true }); };
process.env.MOSAIC_ACCEPTANCE_COMPILED = 'true';
process.env.MOSAIC_FOUNDATION_ACCEPTANCE = 'true';
process.env.MOSAIC_FOUNDATION_STORAGE = 'local'; // Enables isolated same-database restart.
require(path.join(root, 'packages/optimus-api/scripts/mosaic-admin-browser-fixture.cjs'));
