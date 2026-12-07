import { resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isPlaceholder, fixHint, originIssue, resolveAlias, configurationNotices } from './env-contract.mjs';

// Read flags/counts only, before migrations. Never load dotenv, connection payloads or secrets.
// Resolve from the Core working directory as well as this file's source location: hosted
// Dockerfiles install this checker under /usr/local/lib, outside the application package.
export function storageMetadata(env, open) {
  const file = env.SQLITE_DATABASE_PATH;
  if (!file || !existsSync(file)) return { bootstrap: true, managedCredentials: false };
  if (!open) {
    let Database;
    for (const base of [resolve(process.cwd(), 'package.json'), fileURLToPath(new URL('../../packages/core/package.json', import.meta.url))]) {
      try { Database = createRequire(base)('better-sqlite3'); break; } catch {}
    }
    if (!Database) throw Error('STORAGE_METADATA_UNAVAILABLE');
    open = path => new Database(path, { readonly: true, fileMustExist: true, timeout: 5000 });
  }
  let db;
  try {
    db = open(file);
    const has = table => Boolean(db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('table', table));
    const policy = has('op_storage_policy') && Boolean(db.prepare('SELECT 1 FROM op_storage_policy WHERE id = ?').get('main'));
    const media = has('op_sys_oss') && Boolean(db.prepare('SELECT 1 FROM op_sys_oss LIMIT 1').get());
    const managedCredentials = has('op_storage_credential') && Boolean(db.prepare('SELECT 1 FROM op_storage_credential LIMIT 1').get());
    return { bootstrap: !policy && !media, managedCredentials };
  } catch { throw Error('STORAGE_METADATA_UNAVAILABLE'); }
  finally { db?.close(); }
}

const signing = ['JWT_SECRET', 'CLIENT_USER_JWT_SECRET', 'CRYPTO_SECRET', 'SERVICE_TOKEN_SECRET', 'MOSAIC_INTERNAL_CALL_SECRET', 'MOSAIC_PREVIEW_SECRET'];
export function configurationIssues(role, env, storage = { bootstrap: true, managedCredentials: false }) {
  if (!['core', 'portal', 'default-site', 'admin', 'notes'].includes(role)) return ['Unknown service role'];
  const issues = [];
  // Required keys name only field names and fix actions; placeholder values ("待填") are
  // identified as such instead of being judged illegal. Values are never echoed.
  const required = (key, type = 'plain') => {
    if (!env[key]?.trim()) { issues.push(key + ': required — fix: fill ' + key + ' in the deployment config (root template .env.cms.example)'); return false; }
    if (isPlaceholder(env[key])) { issues.push(key + ': placeholder (待填) — ' + fixHint(key, type)); return false; }
    return true;
  };
  const secret = key => {
    if (!required(key, 'secret')) return;
    if (env[key].length < 32) issues.push(key + ': use an independent random secret of at least 32 characters');
  };
  // Origin policy (env-contract): a public origin must be https unless its host is local
  // (localhost/127.0.0.1/::1) — generated local values and remote production values then
  // pass through one rule instead of contradicting each other.
  const url = (key, https, originOnly) => {
    if (!required(key, https ? 'origin' : 'url')) return;
    if (https) { const issue = originIssue(env[key], { originOnly }); if (issue) issues.push(key + ': ' + issue); return; }
    try {
      const value = new URL(env[key]);
      if (!['http:', 'https:'].includes(value.protocol) || value.username || value.password || value.hash || value.search || (originOnly && value.pathname !== '/')) throw Error();
    } catch { issues.push(key + ': invalid ' + (originOnly ? 'origin' : 'URL')); }
  };
  if (env.NODE_ENV !== 'production') issues.push('NODE_ENV: must be production');
  const listenPort = resolveAlias(env, 'PORT');
  if (!/^\d+$/.test(listenPort.value || '') || +listenPort.value < 1 || +listenPort.value > 65535) issues.push(listenPort.key + ': expected 1–65535');
  if (role === 'core') {
    signing.forEach(secret);
    for (const key of ['AUTH_SECRET_ENCRYPTION_KEY', 'AUTH_IDENTIFIER_LOOKUP_KEY']) {
      required(key);
      if (env[key] && (!/^[A-Za-z0-9+/]{43}=$/.test(env[key]) || Buffer.from(env[key], 'base64').length !== 32)) issues.push(key + ': expected Base64 encoding of 32 random bytes');
    }
    if (env.DATABASE_PROVIDER === 'postgresql') {
      required('POSTGRES_HOST');
      if (env.POSTGRES_PORT && (!/^\d+$/.test(env.POSTGRES_PORT) || +env.POSTGRES_PORT < 1 || +env.POSTGRES_PORT > 65535)) {
        issues.push('POSTGRES_PORT: expected 1–65535');
      }
      if (env.MOSAIC_BUNDLED_DATABASE_SECRETS_DIR) {
        if (env.MOSAIC_BUNDLED_DATABASE_SECRETS_DIR !== '/run/mosaic-database') issues.push('MOSAIC_BUNDLED_DATABASE_SECRETS_DIR: unexpected mount path');
      } else {
        required('POSTGRES_DATABASE'); required('POSTGRES_USERNAME'); required('POSTGRES_PASSWORD', 'secret');
        secret('MOSAIC_CONTENT_SECRET');
        if (required('MOSAIC_CONTENT_POSTGRES_URL', 'secret')) {
          try {
            const target = new URL(env.MOSAIC_CONTENT_POSTGRES_URL);
            if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.pathname.length < 2) throw new Error();
          } catch { issues.push('MOSAIC_CONTENT_POSTGRES_URL: expected a PostgreSQL connection URL'); }
        }
      }
    } else {
      issues.push('DATABASE_PROVIDER: production Core requires the PostgreSQL platform and content profile');
    }
    for (const [key, value] of Object.entries({ STORAGE_DATA_DIR: '/data/media', TEST_MODE: 'false', BACKUP_ENABLED: 'false' })) {
      if (env[key] !== value) issues.push(key + ': does not match the hosted Core profile');
    }
    const schemaSync = resolveAlias(env, 'DATABASE_SYNCHRONIZE');
    if (schemaSync.value !== 'false') issues.push(schemaSync.key + ': automatic database schema synchronization must be disabled');
    const provider = storage.bootstrap ? (env.STORAGE_PROVIDER || 'local') : 'local';
    const s3 = ['s3', 'rustfs', 'r2', 'supabase', 'tos'];
    if (!['local', 'aliyun', ...s3].includes(provider)) issues.push('STORAGE_PROVIDER: unsupported provider');
    if (storage.managedCredentials || (storage.bootstrap && provider !== 'local') || env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY) {
      const key = 'MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY';
      required(key);
      if (env[key] && (!/^[A-Za-z0-9+/]{43}=$/.test(env[key]) || Buffer.from(env[key], 'base64').length !== 32)) issues.push(key + ': expected stable Base64 encoding of 32 random bytes');
    }
    let endpoints = [];
    try {
      endpoints = JSON.parse(env.MOSAIC_STORAGE_ALLOWED_ENDPOINTS || '[]');
      if (!Array.isArray(endpoints) || !endpoints.every(item => {
        if (typeof item !== 'string') return false;
        const url = new URL(item);
        return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
      })) throw Error();
    } catch { issues.push('MOSAIC_STORAGE_ALLOWED_ENDPOINTS: expected JSON array of endpoint URLs'); endpoints = []; }
    if (env.MOSAIC_STORAGE_LOCAL_ROOTS) {
      try {
        const roots = JSON.parse(env.MOSAIC_STORAGE_LOCAL_ROOTS);
        if (!roots || typeof roots !== 'object' || Array.isArray(roots) || !Object.keys(roots).length || !Object.entries(roots).every(([key, path]) => /^[a-zA-Z0-9_-]{1,64}$/.test(key) && typeof path === 'string' && isAbsolute(path))) throw Error();
      } catch { issues.push('MOSAIC_STORAGE_LOCAL_ROOTS: expected rootId to absolute path JSON map'); }
    }
    const allowed = endpoint => { if (endpoint && !endpoints.some(item => item.replace(/\/$/, '') === endpoint.replace(/\/$/, ''))) issues.push('MOSAIC_STORAGE_ALLOWED_ENDPOINTS: bootstrap endpoint must be explicitly allowed'); };
    if (s3.includes(provider)) {
      allowed(env.MOSAIC_S3_ENDPOINT);
      for (const key of ['MOSAIC_S3_ACCESS_KEY_ID', 'MOSAIC_S3_SECRET_ACCESS_KEY', 'MOSAIC_S3_BUCKET']) required(key);
      if (!['rustfs', 'r2'].includes(provider)) required('MOSAIC_S3_REGION');
      if (provider !== 's3' || env.MOSAIC_S3_ENDPOINT) url('MOSAIC_S3_ENDPOINT', provider !== 'rustfs', false);
      const bucket = env.MOSAIC_S3_BUCKET || '';
      if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('..')) issues.push('MOSAIC_S3_BUCKET: invalid bucket name');
      for (const key of ['MOSAIC_S3_FORCE_PATH_STYLE', 'MOSAIC_S3_CREATE_BUCKET']) {
        if (env[key] && !['true', 'false'].includes(env[key])) issues.push(key + ': must be true or false');
      }
      if (env.MOSAIC_S3_CREATE_BUCKET === 'true' && provider !== 'rustfs') issues.push('MOSAIC_S3_CREATE_BUCKET: only available for RustFS');
      if (provider === 'supabase') {
        try { if (!new URL(env.MOSAIC_S3_ENDPOINT).pathname.replace(/\/$/, '').endsWith('/storage/v1/s3') || env.MOSAIC_S3_FORCE_PATH_STYLE === 'false') throw Error(); }
        catch { issues.push('MOSAIC_S3_ENDPOINT: invalid Supabase S3 endpoint or addressing mode'); }
      }
    } else if (provider === 'aliyun') {
      allowed(env.ALIYUN_OSS_ENDPOINT);
      for (const key of ['ALIYUN_OSS_REGION', 'ALIYUN_OSS_ACCESS_KEY_ID', 'ALIYUN_OSS_ACCESS_KEY_SECRET', 'ALIYUN_OSS_BUCKET', 'ALIYUN_OSS_THUMBNAIL_BUCKET']) required(key);
    }
    const cacheProvider = env.CACHE_PROVIDER || 'memory', authStateProvider = env.AUTH_STATE_PROVIDER || 'database';
    if (!['memory', 'redis'].includes(cacheProvider)) issues.push('CACHE_PROVIDER: expected memory or redis');
    if (!['database', 'redis'].includes(authStateProvider)) issues.push('AUTH_STATE_PROVIDER: expected database or redis');
    if (cacheProvider === 'redis' || authStateProvider === 'redis') {
      required('REDIS_HOST'); required('REDIS_PASSWORD');
      if (!/^\d+$/.test(env.REDIS_PORT || '') || +env.REDIS_PORT < 1 || +env.REDIS_PORT > 65535) issues.push('REDIS_PORT: expected 1–65535');
      if (env.REDIS_DB !== undefined && (!/^\d+$/.test(env.REDIS_DB) || !Number.isSafeInteger(+env.REDIS_DB))) issues.push('REDIS_DB: expected a nonnegative integer');
    }
    for (const key of ['MOSAIC_ADMIN_BASE_URL', 'MOSAIC_PORTAL_BASE_URL', 'GATEWAY_PUBLIC_ORIGIN']) url(key, false, !key.includes('API'));
    url('MOSAIC_API_URL', false, false);
    if (env.MOSAIC_SITE_URL) url('MOSAIC_SITE_URL', false, true);
    for (const key of ['SITE_PUBLIC_URL', 'SITE_DOMAIN', 'AUTH_PUBLIC_ORIGIN']) url(key, true, true);
    if (env.MOSAIC_PORTAL_PUBLIC_URL) url('MOSAIC_PORTAL_PUBLIC_URL', true, true);
    url('MOSAIC_OAUTH_ISSUER', true, true);
    url('MOSAIC_MCP_RESOURCE_URL', true, false);
    required('MOSAIC_OAUTH_JWKS_PATH');
    if (env.MOSAIC_OAUTH_JWKS_PATH && !isAbsolute(env.MOSAIC_OAUTH_JWKS_PATH)) issues.push('MOSAIC_OAUTH_JWKS_PATH: expected an absolute persistent path');
  } else if (role === 'portal' || role === 'default-site') {
    secret('MOSAIC_SERVICE_IDENTITY_SECRET'); secret('MOSAIC_INTERNAL_CALL_SECRET'); url('MOSAIC_API_URL', false, false); required('MOSAIC_APP_ID'); required('MOSAIC_SERVICE_KEY');
    if (role === 'portal' && env.MOSAIC_SITE_URL) url('MOSAIC_SITE_URL', false, true);
  } else if (role === 'notes') {
    secret('MOSAIC_NOTES_IDENTITY_SECRET'); url('MOSAIC_NOTES_API_URL', false, false);
    if (env.MOSAIC_NOTES_DATABASE_PATH !== '/data/notes/notes.sqlite') issues.push('MOSAIC_NOTES_DATABASE_PATH: expected durable Notes profile');
    if (env.MOSAIC_NOTES_LISTEN_HOST !== '0.0.0.0') issues.push('MOSAIC_NOTES_LISTEN_HOST: expected 0.0.0.0');
  } else {
    secret('MOSAIC_PREVIEW_SECRET'); url('MOSAIC_API_URL', false, false);
    url('MOSAIC_ADMIN_PUBLIC_URL', true, true); url('MOSAIC_PORTAL_PUBLIC_URL', true, true);
  }
  return issues;
}

export { configurationNotices };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const role = process.argv[2];
    const storage = role === 'core' && process.env.DATABASE_PROVIDER === 'sqlite' ? storageMetadata(process.env) : undefined;
    for (const notice of configurationNotices(process.env)) console.error('Mosaic deployment configuration: ' + notice);
    const issues = configurationIssues(role, process.env, storage);
    if (issues.length) { console.error('Mosaic deployment configuration:\n' + issues.join('\n')); process.exitCode = 1; }
  } catch { console.error('Mosaic deployment configuration: STORAGE_METADATA_UNAVAILABLE (check SQLite volume access)'); process.exitCode = 1; }
}
