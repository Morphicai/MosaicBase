import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, copyFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { generateDockerfile, roles } from './gen-dockerfiles.mjs';
import { configurationIssues, storageMetadata } from '../deploy/entrypoint/check-env.mjs';
import { composeRequiredKeys, keyTypes, aliasGroups, configurationNotices } from '../deploy/entrypoint/env-contract.mjs';

const secret = 'synthetic-runtime-only-secret-value-1234567890';
const valid = () => ({
  NODE_ENV: 'production', PORT: '8084', DATABASE_PROVIDER: 'postgresql', CACHE_PROVIDER: 'memory', AUTH_STATE_PROVIDER: 'database', STORAGE_PROVIDER: 'local',
  POSTGRES_HOST: 'postgres.test.internal', POSTGRES_DATABASE: 'mosaic_platform', POSTGRES_USERNAME: 'mosaic_platform', POSTGRES_PASSWORD: secret,
  MOSAIC_CONTENT_POSTGRES_URL: 'postgresql://mosaic_content:placeholder@postgres.test.internal:5432/mosaic_content', MOSAIC_CONTENT_SECRET: secret,
  STORAGE_DATA_DIR: '/data/media',
  DB_SYNCHRONIZE: 'false', TEST_MODE: 'false', BACKUP_ENABLED: 'false',
  JWT_SECRET: secret, CLIENT_USER_JWT_SECRET: secret, CRYPTO_SECRET: secret, SERVICE_TOKEN_SECRET: secret,
  MOSAIC_INTERNAL_CALL_SECRET: secret, MOSAIC_PREVIEW_SECRET: secret,
  AUTH_SECRET_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), AUTH_IDENTIFIER_LOOKUP_KEY: Buffer.alloc(32, 2).toString('base64'),
  MOSAIC_ADMIN_BASE_URL: 'http://admin.test.internal:8090', MOSAIC_PORTAL_BASE_URL: 'http://portal.test.internal:8086',
  GATEWAY_PUBLIC_ORIGIN: 'http://core.test.internal:8084', AUTH_PUBLIC_ORIGIN: 'https://site.example.com',
  SITE_PUBLIC_URL: 'https://site.example.com', SITE_DOMAIN: 'https://admin.example.com',
  MOSAIC_OAUTH_ISSUER: 'https://site.example.com', MOSAIC_MCP_RESOURCE_URL: 'https://site.example.com/mcp', MOSAIC_OAUTH_JWKS_PATH: '/data/identities/oauth/jwks.json',
  MOSAIC_SERVICE_IDENTITY_SECRET: secret, MOSAIC_APP_ID: 'mosaic-default-site', MOSAIC_SERVICE_KEY: 'mosaic-default-site',
  MOSAIC_API_URL: 'http://core.test.internal:8084/api', MOSAIC_ADMIN_PUBLIC_URL: 'https://admin.example.com', MOSAIC_PORTAL_PUBLIC_URL: 'https://site.example.com',
  MOSAIC_NOTES_API_URL: 'http://core.test.internal:8084/api', MOSAIC_NOTES_IDENTITY_SECRET: secret,
  MOSAIC_NOTES_DATABASE_PATH: '/data/notes/notes.sqlite', MOSAIC_NOTES_LISTEN_HOST: '0.0.0.0',
});

test('CMS Skill stays in the Docker build context despite the Markdown exclusion', () => {
  const ignore = readFileSync('.dockerignore', 'utf8');
  assert.match(ignore, /!packages\/core\/src\/system\/mcp\/assets\/mosaic-cms\/SKILL\.md/);
  assert.ok(readFileSync('packages/core/src/system/mcp/assets/mosaic-cms/SKILL.md', 'utf8').includes('cms_get_guidance'));
});

test('selected Dockerfiles preserve canonical stages and expose only their application', () => {
  const source = readFileSync('Dockerfile', 'utf8');
  for (const role of roles) {
    const generated = generateDockerfile(source, role);
    assert.equal(readFileSync('Dockerfile.' + role, 'utf8'), generated);
    assert.equal([...generated.matchAll(/^EXPOSE /gm)].length, 1);
    assert.match(generated, new RegExp('EXPOSE ' + { core: 8084, portal: 8086, 'default-site': 8184, admin: 8090, notes: 8186 }[role]));
    assert(generated.includes(`ENTRYPOINT ["/usr/local/bin/mosaic-entry", "${role}"]`));
    for (const other of roles.filter(name => name !== role)) assert(!generated.includes('FROM runtime-base AS ' + other));
    assert(!/^ARG .*SECRET/m.test(generated));
  }
});

test('unknown role or incomplete canonical source fails rather than silently choosing Admin', () => {
  assert.throws(() => generateDockerfile('', 'portal'), /stage missing/);
  assert.throws(() => generateDockerfile('', 'other'), /Unknown/);
});

test('dashboard templates accept completed placeholders and provider-issued Redis passwords', () => {
  for (const role of roles) {
    const template = readFileSync(`deploy/entrypoint/${role}.env.example`, 'utf8');
    const env = Object.fromEntries(template.split('\n').filter(line => line && !line.startsWith('#')).map(line => {
      const split = line.indexOf('=');
      const key = line.slice(0, split), value = line.slice(split + 1);
      return [key, value ? value.replace(/<[^>]+>/g, 'service.test.internal') : valid()[key]];
    }));
    assert.equal(env.ZBPACK_DOCKERFILE_PATH, `Dockerfile.${role}`);
    assert.deepEqual(configurationIssues(role, env), []);
  }
  assert.deepEqual(configurationIssues('core', { ...valid(), REDIS_PASSWORD: 'provider-password' }), []);
});

test('PORT is taken from the platform and invalid values fail before binding', () => {
  for (const value of ['', '0', '65536', '8080suffix']) assert(configurationIssues('portal', { ...valid(), PORT: value }).some(issue => issue.startsWith('PORT:')));
  assert.deepEqual(configurationIssues('core', { ...valid(), PORT: '18084' }), []);
});

test('Redis is optional and only selected backends require Redis configuration', () => {
  const defaults = valid(); delete defaults.CACHE_PROVIDER; delete defaults.AUTH_STATE_PROVIDER;
  assert.deepEqual(configurationIssues('core', defaults), []);
  for (const selected of [{ CACHE_PROVIDER: 'redis' }, { AUTH_STATE_PROVIDER: 'redis' }, { CACHE_PROVIDER: 'redis', AUTH_STATE_PROVIDER: 'redis' }]) {
    const env = { ...valid(), ...selected };
    for (const key of ['REDIS_HOST', 'REDIS_PORT', 'REDIS_PASSWORD']) assert(configurationIssues('core', env).some(issue => issue.startsWith(key + ':')));
    assert.deepEqual(configurationIssues('core', { ...env, REDIS_HOST: 'redis.test.internal', REDIS_PORT: '6379', REDIS_DB: '0', REDIS_PASSWORD: secret }), []);
  }
  assert(configurationIssues('core', { ...valid(), AUTH_STATE_PROVIDER: 'memory' }).some(issue => issue.startsWith('AUTH_STATE_PROVIDER:')));
  assert(configurationIssues('core', { ...valid(), CACHE_PROVIDER: 'unknown' }).some(issue => issue.startsWith('CACHE_PROVIDER:')));
});

test('hosted storage accepts all five S3 profiles and checks secret fields without logging values', () => {
  for (const provider of ['rustfs', 'r2', 'supabase', 's3', 'tos']) {
    const env = { ...valid(), STORAGE_PROVIDER: provider, MOSAIC_S3_ACCESS_KEY_ID: secret, MOSAIC_S3_SECRET_ACCESS_KEY: secret, MOSAIC_S3_BUCKET: 'mosaic-media', MOSAIC_S3_REGION: 'us-east-1', MOSAIC_S3_ENDPOINT: provider === 'supabase' ? 'https://project.storage.supabase.co/storage/v1/s3' : provider === 'rustfs' ? 'http://storage.test.internal:9000' : 'https://storage.example.com' };
    env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
    env.MOSAIC_STORAGE_ALLOWED_ENDPOINTS = JSON.stringify([env.MOSAIC_S3_ENDPOINT]);
    assert.deepEqual(configurationIssues('core', env), []);
    delete env.MOSAIC_S3_SECRET_ACCESS_KEY;
    const issues = configurationIssues('core', env).join('\n');
    assert(issues.includes('MOSAIC_S3_SECRET_ACCESS_KEY')); assert(!issues.includes(secret));
  }
});

test('saved connections ignore withdrawn bootstrap variables but retain an independent storage root key requirement', () => {
  const managed = { bootstrap: false, managedCredentials: true }, env = { ...valid(), STORAGE_PROVIDER: 'rustfs' };
  assert(configurationIssues('core', env, managed).some(issue => issue.startsWith('MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY:')));
  env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  assert.deepEqual(configurationIssues('core', env, managed), []);
  assert.deepEqual(configurationIssues('core', valid(), { bootstrap: false, managedCredentials: false }), []);
  assert(configurationIssues('core', { ...valid(), MOSAIC_STORAGE_LOCAL_ROOTS: '{"default":"relative"}' }).some(issue => issue.startsWith('MOSAIC_STORAGE_LOCAL_ROOTS:')));
  assert(configurationIssues('core', { ...valid(), MOSAIC_STORAGE_ALLOWED_ENDPOINTS: '["http://user:secret@private/"]' }).some(issue => issue.startsWith('MOSAIC_STORAGE_ALLOWED_ENDPOINTS:')));
});

test('read-only preflight detects fresh, conversion and managed SQLite states and works from its installed path', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'mosaic-preflight-')), path = resolve(directory, 'storage.sqlite');
  const Database = createRequire(resolve('packages/core/package.json'))('better-sqlite3');
  const env = { ...valid(), SQLITE_DATABASE_PATH: path };
  const inspect = () => storageMetadata(env);
  try {
    assert.deepEqual(inspect(), { bootstrap: true, managedCredentials: false });
    const db = new Database(path);
    try {
      db.exec('CREATE TABLE op_sys_oss (id INTEGER PRIMARY KEY); INSERT INTO op_sys_oss VALUES (1)');
      assert.deepEqual(inspect(), { bootstrap: false, managedCredentials: false });
      db.exec("CREATE TABLE op_storage_policy (id TEXT PRIMARY KEY); INSERT INTO op_storage_policy VALUES ('main'); CREATE TABLE op_storage_credential (id TEXT PRIMARY KEY); INSERT INTO op_storage_credential VALUES ('synthetic')");
      assert.deepEqual(inspect(), { bootstrap: false, managedCredentials: true });
    } finally { db.close(); }
    const installed = resolve(directory, 'check-env.mjs'); copyFileSync(resolve('deploy/entrypoint/check-env.mjs'), installed);
    copyFileSync(resolve('deploy/entrypoint/env-contract.mjs'), resolve(directory, 'env-contract.mjs'));
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `import { storageMetadata } from ${JSON.stringify(new URL('file://' + installed).href)}; console.log(JSON.stringify(storageMetadata(process.env)))`], { cwd: resolve('packages/core'), env, encoding: 'utf8' });
    assert.equal(result.status, 0); assert.deepEqual(JSON.parse(result.stdout), { bootstrap: false, managedCredentials: true });
    writeFileSync(path, 'invalid SQLite file');
    assert.throws(inspect, /STORAGE_METADATA_UNAVAILABLE/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('hosted storage rejects MinIO, insecure cloud endpoints and cloud bucket creation', () => {
  assert(configurationIssues('core', { ...valid(), STORAGE_PROVIDER: 'minio' }).some(issue => issue.startsWith('STORAGE_PROVIDER:')));
  const issues = configurationIssues('core', { ...valid(), STORAGE_PROVIDER: 'r2', MOSAIC_S3_ENDPOINT: 'http://storage.example.com', MOSAIC_S3_CREATE_BUCKET: 'true' });
  for (const key of ['MOSAIC_S3_ENDPOINT', 'MOSAIC_S3_CREATE_BUCKET']) assert(issues.some(issue => issue.startsWith(key + ':')));
});

test('missing secrets, unsafe origin and altered data profile are explicit key-only failures', () => {
  const issues = configurationIssues('core', { ...valid(), JWT_SECRET: '', AUTH_SECRET_ENCRYPTION_KEY: 'invalid', AUTH_PUBLIC_ORIGIN: 'http://site.example.com', DATABASE_PROVIDER: 'sqlite' });
  for (const key of ['JWT_SECRET', 'AUTH_SECRET_ENCRYPTION_KEY', 'AUTH_PUBLIC_ORIGIN', 'DATABASE_PROVIDER']) assert(issues.some(issue => issue.startsWith(key + ':')));
  assert(!issues.join('\n').includes(secret));
  assert(configurationIssues('admin', { ...valid(), MOSAIC_ADMIN_PUBLIC_URL: 'https://admin.example.com/path' }).some(issue => issue.startsWith('MOSAIC_ADMIN_PUBLIC_URL:')));
});

test('production Core refuses to fall back when the content database profile is absent', () => {
  // Platform DB may be SQLite/MySQL/PostgreSQL; content engine (Payload) must be PostgreSQL.
  const deployed = spawnSync(process.execPath, ['deploy/runtime/core.mjs'], {
    env: { NODE_ENV: 'production', DATABASE_PROVIDER: 'sqlite' }, encoding: 'utf8',
  });
  assert.equal(deployed.status, 1);
  assert.match(deployed.stderr, /Production Core requires the PostgreSQL content profile/);
  const issues = configurationIssues('core', { ...valid(), MOSAIC_CONTENT_POSTGRES_URL: '' });
  assert(issues.some(issue => issue.startsWith('MOSAIC_CONTENT_POSTGRES_URL:')));
});

test('CLI failure exits nonzero without leaking supplied environment values', () => {
  const env = valid(); delete env.MOSAIC_PREVIEW_SECRET;
  const result = spawnSync(process.execPath, [resolve('deploy/entrypoint/check-env.mjs'), 'admin'], { env, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert(result.stderr.includes('MOSAIC_PREVIEW_SECRET'));
  assert(!result.stderr.includes(secret));
  assert.equal(spawnSync(process.execPath, [resolve('deploy/entrypoint/check-env.mjs'), 'admin'], { env: valid() }).status, 0);
});

test('entrypoint is valid shell and preserves exec with an explicit privilege drop', () => {
  assert.equal(spawnSync('sh', ['-n', 'deploy/entrypoint/entrypoint.sh']).status, 0);
  const source = readFileSync('deploy/entrypoint/entrypoint.sh', 'utf8');
  assert(source.includes('exec su-exec node'));
  assert(source.includes('export APP_PORT="$PORT"'));
  assert(!source.includes('chown -R'));
});

test('env contract matches the compose required keys and covers the root template', () => {
  const compose = readFileSync('docker-compose.cms.yml', 'utf8');
  const composeKeys = [...new Set([...compose.matchAll(/\$\{([A-Z0-9_]+):\?/g)].map(match => match[1]))].sort();
  assert.deepEqual(composeKeys, [...composeRequiredKeys].sort());
  const templateKeys = [...readFileSync('.env.cms.example', 'utf8').matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map(match => match[1]);
  for (const key of templateKeys) assert(key in keyTypes, key + ' missing from the env contract');
});

test('stack.sh generated values pass the very checker they feed (no generator/validator mutual exclusion)', () => {
  const script = readFileSync('deploy/stack.sh', 'utf8');
  const block = script.split('cat > "$ENV_FILE" <<EOF')[1].split('\nEOF')[0];
  const generated = Object.fromEntries(block.split('\n').map(line => line.trim()).filter(line => /^[A-Z0-9_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  for (const [key, value] of Object.entries(generated)) {
    if (value === '$(rand base64url)') generated[key] = 'x'.repeat(43);
    if (value === '$(rand base64)') generated[key] = Buffer.alloc(32, 7).toString('base64');
  }
  assert.equal(generated.SITE_DOMAIN, 'http://localhost:8090');
  assert.deepEqual(configurationIssues('core', { ...valid(), ...generated, AUTH_PUBLIC_ORIGIN: generated.MOSAIC_AUTH_PUBLIC_ORIGIN }), []);
  assert.deepEqual(configurationIssues('admin', { ...valid(), ...generated }), []);
  assert.deepEqual(configurationIssues('portal', { ...valid(), ...generated }), []);
});

test('remote http origins are rejected while generated local http origins pass', () => {
  assert(configurationIssues('core', { ...valid(), SITE_PUBLIC_URL: 'http://site.example.com' }).some(issue => issue.startsWith('SITE_PUBLIC_URL:')));
  assert(configurationIssues('admin', { ...valid(), MOSAIC_ADMIN_PUBLIC_URL: 'http://admin.example.com' }).some(issue => issue.startsWith('MOSAIC_ADMIN_PUBLIC_URL:')));
  assert(configurationIssues('core', { ...valid(), AUTH_PUBLIC_ORIGIN: 'https://site.example.com/nope' }).some(issue => issue.startsWith('AUTH_PUBLIC_ORIGIN:')));
});

test('the canonical API address is required; generic infrastructure aliases still work', () => {
  const missing = { ...valid() };
  delete missing.MOSAIC_API_URL;
  for (const role of ['core', 'portal', 'default-site', 'admin']) {
    assert(configurationIssues(role, missing).some(issue => issue.startsWith('MOSAIC_API_URL: required')));
  }
  const port = { ...valid() }; delete port.PORT; port.APP_PORT = '8084';
  assert.deepEqual(configurationIssues('portal', port), []);
  assert(configurationNotices(port).some(line => line.startsWith('APP_PORT: deprecated') && line.includes('PORT')));
  const schema = { ...valid() }; delete schema.DB_SYNCHRONIZE; schema.DATABASE_SYNCHRONIZE = 'false';
  assert.deepEqual(configurationIssues('core', schema), []);
  assert.deepEqual(configurationNotices(schema), []);
});

test('placeholders are identified as 待填 with fix guidance and no value echo', () => {
  const issues = configurationIssues('core', { ...valid(), JWT_SECRET: 'change-me-jwt', MOSAIC_PREVIEW_SECRET: '<secret>' });
  assert(issues.some(issue => issue.startsWith('JWT_SECRET: placeholder (待填)') && issue.includes('fix:')));
  assert(issues.some(issue => issue.startsWith('MOSAIC_PREVIEW_SECRET: placeholder (待填)')));
  assert(!issues.join('\n').includes('change-me-jwt'));
  assert(configurationIssues('admin', { ...valid(), MOSAIC_PREVIEW_SECRET: '' }).some(issue => issue.startsWith('MOSAIC_PREVIEW_SECRET: required') && issue.includes('fix:')));
});

test('templates and the generation script write only canonical names', () => {
  for (const group of aliasGroups) for (const name of group.legacy) {
    for (const file of ['.env.cms.example', 'deploy/stack.sh']) {
      assert(!new RegExp('^\\s*' + name + '=', 'm').test(readFileSync(file, 'utf8')), file + ' writes the legacy name ' + name);
    }
  }
});

test('three template tiers keep one name per configuration key', () => {
  const rootKeys = new Set([...readFileSync('.env.cms.example', 'utf8').matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map(match => match[1]));
  for (const key of composeRequiredKeys) assert(rootKeys.has(key), key + ' missing from the root template');
  for (const role of roles) {
    const template = readFileSync(`deploy/entrypoint/${role}.env.example`, 'utf8');
    const keys = [...template.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map(match => match[1]);
    for (const key of keys) if (key in keyTypes) assert(rootKeys.has(key), `${role}.env.example uses the contract key ${key} that the root template does not cover`);
    for (const group of aliasGroups) {
      const assigned = [group.canonical, ...group.legacy].filter(name => keys.includes(name));
      assert(assigned.length <= 1, `${role}.env.example mixes names of one key: ${assigned.join(', ')}`);
    }
  }
  for (const pkg of ['packages/core/.env.example', 'packages/auth-provider-better-auth-service/.env.example']) {
    const template = readFileSync(pkg, 'utf8');
    const keys = [...template.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map(match => match[1]);
    for (const group of aliasGroups) {
      const legacyAssigned = group.legacy.filter(name => keys.includes(name));
      if (legacyAssigned.length) assert(/deprecated/i.test(template), pkg + ' must mark ' + legacyAssigned.join(', ') + ' as deprecated');
    }
  }
});
