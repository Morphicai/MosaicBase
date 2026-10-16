import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const signing = ['JWT_SECRET', 'CLIENT_USER_JWT_SECRET', 'CRYPTO_SECRET', 'SERVICE_TOKEN_SECRET', 'OPTIMUS_INTERNAL_CALL_SECRET', 'MOSAIC_PREVIEW_SECRET'];
export function configurationIssues(role, env) {
  if (!['core', 'portal', 'admin'].includes(role)) return ['Unknown service role'];
  const issues = [];
  const required = key => { if (!env[key]?.trim()) issues.push(key + ': required'); };
  const secret = key => {
    required(key);
    if (env[key] && (env[key].length < 32 || /^(?:change[-_ ]?me|replace[-_ ]?me|your[-_])/i.test(env[key]))) issues.push(key + ': use an independent random secret of at least 32 characters');
  };
  const url = (key, https, originOnly) => {
    required(key);
    if (!env[key]) return;
    try {
      const value = new URL(env[key]);
      if (!(https ? value.protocol === 'https:' : ['http:', 'https:'].includes(value.protocol)) || value.username || value.password || value.hash || value.search || (originOnly && value.pathname !== '/')) throw Error();
    } catch { issues.push(key + ': invalid ' + (https ? 'HTTPS ' : '') + (originOnly ? 'origin' : 'URL')); }
  };
  if (env.NODE_ENV !== 'production') issues.push('NODE_ENV: must be production');
  if (!/^\d+$/.test(env.PORT || '') || +env.PORT < 1 || +env.PORT > 65535) issues.push('PORT: expected 1–65535');
  if (role === 'core') {
    signing.forEach(secret);
    for (const key of ['AUTH_SECRET_ENCRYPTION_KEY', 'AUTH_IDENTIFIER_LOOKUP_KEY']) {
      required(key);
      if (env[key] && (!/^[A-Za-z0-9+/]{43}=$/.test(env[key]) || Buffer.from(env[key], 'base64').length !== 32)) issues.push(key + ': expected Base64 encoding of 32 random bytes');
    }
    for (const [key, value] of Object.entries({ DATABASE_PROVIDER: 'sqlite', STORAGE_PROVIDER: 'local', CACHE_PROVIDER: 'redis', SQLITE_DATABASE_PATH: '/data/sqlite/optimus.db', STORAGE_DATA_DIR: '/data/media', DB_SYNCHRONIZE: 'false', TEST_MODE: 'false', BYPASS_CAPTCHA: 'false', BACKUP_ENABLED: 'false' })) {
      if (env[key] !== value) issues.push(key + ': does not match the hosted SQLite/local profile');
    }
    required('REDIS_HOST'); required('REDIS_PASSWORD');
    if (!/^\d+$/.test(env.REDIS_PORT || '') || +env.REDIS_PORT < 1 || +env.REDIS_PORT > 65535) issues.push('REDIS_PORT: expected 1–65535');
    for (const key of ['MOSAIC_ADMIN_BASE_URL', 'OPTIMUS_NEXT_BASE_URL', 'OPTIMUS_API_BASE_URL', 'OPTIMUS_API_URL', 'GATEWAY_PUBLIC_ORIGIN']) url(key, false, !key.includes('API'));
    for (const key of ['SITE_PUBLIC_URL', 'SITE_DOMAIN', 'AUTH_PUBLIC_ORIGIN']) url(key, true, true);
  } else if (role === 'portal') {
    secret('OPTIMUS_INTERNAL_CALL_SECRET'); secret('MOSAIC_PREVIEW_SECRET'); url('OPTIMUS_API_URL', false, false);
  } else {
    secret('MOSAIC_PREVIEW_SECRET'); url('MOSAIC_API_URL', false, false);
    url('MOSAIC_ADMIN_PUBLIC_URL', true, true); url('MOSAIC_PORTAL_PUBLIC_URL', true, true);
  }
  return issues;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const issues = configurationIssues(process.argv[2], process.env);
  if (issues.length) { console.error('Mosaic deployment configuration:\n' + issues.join('\n')); process.exitCode = 1; }
}
