// Machine-readable deployment configuration contract — the single source for the
// required key set, key types, placeholder rules, origin policy and legacy-name aliases.
// check-env.mjs consumes these definitions; scripts/deploy-files.test.mjs asserts that
// docker-compose.cms.yml, the root template and the generation list agree with them.
// The naming transition policy (canonical names, deprecation, removal plan) is documented
// in docs/ENVIRONMENT.md under "Naming transition".

/** Keys docker-compose.cms.yml refuses to start without (`${KEY:?}`). Must match the file exactly. */
export const composeRequiredKeys = Object.freeze([
  'JWT_SECRET',
  'CLIENT_USER_JWT_SECRET',
  'SERVICE_TOKEN_SECRET',
  'MOSAIC_INTERNAL_CALL_SECRET',
  'AUTH_SECRET_ENCRYPTION_KEY',
  'AUTH_IDENTIFIER_LOOKUP_KEY',
  'CRYPTO_SECRET',
  'MOSAIC_PREVIEW_SECRET',
]);

/**
 * Deployment-contract keys and their types:
 *   secret — credential material (never echoed, min length / encoding rules apply)
 *   url    — absolute http(s) URL, internal wiring may be plain http
 *   origin — public-facing origin: https required unless the host is local
 *   port   — numeric 1–65535
 *   plain  — enum or free-form scalar
 * Every key of the root template and of composeRequiredKeys must appear here.
 */
export const keyTypes = Object.freeze({
  // required shared secrets (compose `:?`)
  JWT_SECRET: 'secret',
  CLIENT_USER_JWT_SECRET: 'secret',
  SERVICE_TOKEN_SECRET: 'secret',
  MOSAIC_INTERNAL_CALL_SECRET: 'secret',
  AUTH_SECRET_ENCRYPTION_KEY: 'secret',
  AUTH_IDENTIFIER_LOOKUP_KEY: 'secret',
  CRYPTO_SECRET: 'secret',
  MOSAIC_PREVIEW_SECRET: 'secret',
  // optional secrets
  MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY: 'secret',
  AUTH_EMAIL_SMTP_PASSWORD: 'secret',
  // public origins (https unless local)
  SITE_DOMAIN: 'origin',
  SITE_PUBLIC_URL: 'origin',
  MOSAIC_ADMIN_PUBLIC_URL: 'origin',
  MOSAIC_PORTAL_PUBLIC_URL: 'origin',
  MOSAIC_AUTH_PUBLIC_ORIGIN: 'origin',
  MOSAIC_OAUTH_ISSUER: 'origin',
  MOSAIC_MCP_RESOURCE_URL: 'url',
  // host-side published ports
  MOSAIC_CORE_PORT: 'port',
  MOSAIC_PORTAL_PORT: 'port',
  MOSAIC_ADMIN_PORT: 'port',
  // plain contract keys
  CACHE_PROVIDER: 'plain',
  AUTH_STATE_PROVIDER: 'plain',
  JWT_EXPIRES_IN: 'plain',
  JWT_REFRESH_EXPIRES_IN: 'plain',
  MOSAIC_BIND_HOST: 'plain',
  MOSAIC_OAUTH_JWKS_PATH: 'plain',
  MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN: 'plain',
  MOSAIC_OAUTH_TRUST_PORTAL_CLIENT_IP: 'plain',
  MOSAIC_PORTAL_TRUST_PROXY: 'plain',
  MOSAIC_MCP_UPSTREAM_TIMEOUT_MS: 'plain',
  MOSAIC_ADMIN_DEMO_ENABLED: 'plain',
  MOSAIC_DEFAULT_COMPOSITION: 'plain',
  MOSAIC_MF_EXTENSIONS: 'plain',
  MOSAIC_MF_NODE_EXTENSIONS: 'plain',
  STORAGE_PROVIDER: 'plain',
  MOSAIC_STORAGE_LOCAL_ROOTS: 'plain',
  MOSAIC_STORAGE_ALLOWED_ENDPOINTS: 'plain',
  REMOTE_ENDPOINT_ALLOWED_CIDRS: 'plain',
  REMOTE_ENDPOINT_ALLOWED_PORTS: 'plain',
  AUTH_EMAIL_SMTP_HOST: 'plain',
  AUTH_EMAIL_SMTP_PORT: 'port',
  AUTH_EMAIL_SMTP_USER: 'plain',
  AUTH_EMAIL_SMTP_SECURE: 'plain',
  AUTH_EMAIL_SMTP_REQUIRE_TLS: 'plain',
  AUTH_EMAIL_FROM: 'plain',
  ADMIN_INVITATION_TTL_HOURS: 'plain',
});

/**
 * Legacy → canonical name groups (docs/ENVIRONMENT.md "Naming transition").
 * During the transition the legacy names still work (read-compatible); templates and
 * generation scripts write only the canonical name; the legacy names are removed after
 * the transition period. When both are set, the canonical name wins.
 */
export const aliasGroups = Object.freeze([
  { canonical: 'PORT', legacy: Object.freeze(['APP_PORT']), concept: 'service listen port' },
  { canonical: 'DATABASE_SYNCHRONIZE', legacy: Object.freeze(['DB_SYNCHRONIZE']), concept: 'TypeORM schema sync flag' },
]);

/** Values that are template placeholders ("待填"), not real configuration. */
export function isPlaceholder(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^(?:change[-_ ]?me|replace[-_ ]?me|your[-_]|todo\b|fixme\b|待填)/i.test(trimmed) || /^<[^>]+>$/.test(trimmed);
}

/** Fix guidance for a missing or placeholder value. Field names only, never values. */
export function fixHint(key, type) {
  return type === 'secret'
    ? `fix: replace it in the deployment config with an independent random secret (openssl rand -base64 32)`
    : `fix: replace it in the deployment config with a real value`;
}

/**
 * Origin policy for public-facing values: an origin whose host is local
 * (localhost / 127.0.0.1 / ::1) may use plain http; any remote host requires https.
 * Returns a message fragment when the value violates the policy, otherwise null.
 */
export function originIssue(value, { originOnly = false } = {}) {
  let url;
  try { url = new URL(value); } catch { return 'invalid HTTPS origin'; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search || (originOnly && url.pathname !== '/')) {
    return 'invalid HTTPS origin';
  }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
  if (!local && url.protocol !== 'https:') return 'invalid HTTPS origin (remote origins must use https; http is only allowed for local hosts)';
  return null;
}

/** Resolve a canonical key against its alias group. Canonical value always wins. */
export function resolveAlias(env, canonical) {
  const group = aliasGroups.find(entry => entry.canonical === canonical);
  if (!group) return { key: canonical, value: env[canonical], legacyUsed: [] };
  const legacyUsed = group.legacy.filter(name => env[name] !== undefined && env[name] !== '');
  if (env[canonical] !== undefined && env[canonical] !== '') return { key: canonical, value: env[canonical], legacyUsed };
  const source = group.legacy.find(name => env[name] !== undefined && env[name] !== '');
  return { key: source || canonical, value: source ? env[source] : env[canonical], legacyUsed };
}

/** Deprecation notices for legacy names present in the deployment configuration. */
export function configurationNotices(env) {
  const notices = [];
  for (const group of aliasGroups) {
    for (const name of group.legacy) {
      if (env[name] !== undefined && env[name] !== '') {
        const winner = env[group.canonical] !== undefined && env[group.canonical] !== '' ? `; ${group.canonical} takes precedence` : '';
        notices.push(`${name}: deprecated name for ${group.concept}, use ${group.canonical} (see docs/ENVIRONMENT.md, "Naming transition")${winner}`);
      }
    }
  }
  return notices;
}
