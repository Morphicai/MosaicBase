import { homedir } from 'node:os';
import { join } from 'node:path';

export function envValue(env, name, redactor, sensitive = true) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !env[name]) throw new Error(`Environment variable ${name} is required`);
  if (sensitive) redactor.remember(env[name]);
  return env[name];
}

export function loadTarget(env) {
  const configured = env.OPTIMUS_CLI_ORIGIN || env.OPTIMUS_API_URL || 'http://localhost:8084';
  let url;
  try { url = new URL(configured); } catch { throw new Error('Gateway origin must be a valid HTTP(S) URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      !['/', '/api', '/api/'].includes(url.pathname)) {
    throw new Error('Gateway origin must contain only an HTTP(S) origin (OPTIMUS_API_URL may end in /api)');
  }
  return {
    name: env.OPTIMUS_CLI_TARGET || 'dev', origin: url.origin,
    stateDirectory: env.OPTIMUS_CLI_STATE_DIR || join(homedir(), '.optimus-cli'),
  };
}

export function resolvePath(origin, path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[\\\r\n\x00-\x20]/.test(path)) {
    throw new Error('API path must be a Gateway-relative path beginning with a single /');
  }
  const url = new URL(path, origin);
  if (url.origin !== origin || url.hash) throw new Error('API path must stay on the configured Gateway and contain no fragment');
  return url;
}
