const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const requireCore = createRequire(resolve(__dirname, '../../../packages/optimus-api/package.json'));
requireCore('reflect-metadata');
const { createConnection } = requireCore('typeorm');
const { readdirSync } = require('node:fs');
const migrations = readdirSync(resolve(__dirname, '../../../packages/optimus-api/dist/src/migrations')).filter(name => /^\d{13}-.+\.js$/.test(name)).sort().flatMap(name=>Object.values(requireCore('./dist/src/migrations/'+name)));
const { FederationModuleEntity, FederationApplicationEntity, FederationRevisionState } = requireCore('./dist/src/system/federation/federation.entity');
const { ServiceRegistryEntity } = requireCore('./dist/src/system/service-ops/service-registry.entity');
const { FederationService } = requireCore('./dist/src/system/federation/federation.service');
const name = 'mosaic-mf-audit-' + randomUUID().slice(0, 8), password = randomBytes(24).toString('hex');
const docker = args => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let db;
(async () => {
  docker(['run', '-d', '--rm', '--name', name, '-e', `MYSQL_ROOT_PASSWORD=${password}`, '-e', 'MYSQL_DATABASE=mosaic_mf_audit', '-p', '127.0.0.1::3306', 'mysql:8.4']);
  try {
    const port = Number(docker(['port', name, '3306/tcp']).split(':').pop());
    const options = { type: 'mysql', host: '127.0.0.1', port, username: 'root', password, database: 'mosaic_mf_audit', entities: [FederationModuleEntity, FederationApplicationEntity, FederationRevisionState, ServiceRegistryEntity], migrations, synchronize: false };
    for (let attempt = 0; attempt < 100; attempt++) {
      try { db = await createConnection({ ...options, name: randomUUID() }); break; } catch { await new Promise(resolve => setTimeout(resolve, 300)); }
    }
    assert(db, 'Temporary MySQL did not start');
    await db.runMigrations();
    const service = new FederationService(db);
    const module = target => ({ name: 'MySQL module', target, entry: 'https://mf.example/mf-manifest.json', expose: './sdk', enabled: true });
    await service.saveModule('browser', module('browser'), true);
    await service.saveModule('node', module('node'), true);
    await assert.rejects(service.saveModule('browser', module('browser'), true), { status: 409 });
    const application = { name: 'MySQL application', enabled: true, ownerServiceKey: null, browser: { shell: 'browser', bindings: { content: 'browser' } }, node: null, expectedRevision:0 };
    await service.saveApplication('audit', application);
    await assert.rejects(service.saveApplication('audit', { ...application, expectedRevision:1, name: 'must rollback', browser: { shell: 'browser', bindings: { content: 'node' } } }), { status: 400 });
    assert.equal((await service.getApplication('audit')).name, application.name);
    await assert.rejects(service.removeModule('browser',{expectedRevision:1}), { status: 409 });
    await assert.rejects(service.saveModule('browser', {...module('node'),expectedRevision:1}), { status: 409 });
    await service.saveModule('racing', module('browser'), true);
    await Promise.allSettled([
      service.saveApplication('raced', { ...application, browser: { shell: 'racing', bindings: {} } }),
      service.removeModule('racing',{expectedRevision:1}),
    ]);
    const raced = await db.getRepository(FederationApplicationEntity).findOne('raced');
    if (raced) assert(await db.getRepository(FederationModuleEntity).findOne('racing'), 'Concurrent deletion must not leave dangling references');
    await db.close(); db = await createConnection({ ...options, name: randomUUID() }); await db.runMigrations();
    const reopened = new FederationService(db);
    assert.equal((await reopened.browserBootstrap('audit')).bindings.content, 'browser');
    await reopened.removeModule('node',{expectedRevision:1}); assert(!(await reopened.listModules()).some(row => row.key === 'node'));
    console.log(JSON.stringify({ mysql: '8.4', passed: ['portable migration', 'unique keys', 'atomic target validation', 'reference deletion/target conflict', 'concurrent writer/deletion integrity', 'connection restart persistence', 'unreferenced deletion'], scope: 'new configuration tables; not full Core/MySQL runtime' }));
  } finally {
    if (db?.isConnected) await db.close();
    docker(['rm', '-f', '-v', name]);
  }
})().catch(error => { console.error(error.message.replaceAll(password, '[REDACTED]')); process.exitCode = 1; });
