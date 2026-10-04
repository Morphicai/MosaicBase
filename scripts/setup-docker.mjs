#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  output: { type: 'string', default: '.env.docker.local' },
  'admin-port': { type: 'string', default: '8080' },
  'site-port': { type: 'string', default: '8086' },
  'auth-port': { type: 'string', default: '8106' },
} });
const entries = [];
for (const [option, key] of [['admin-port','ADMIN_PORT'], ['site-port','SITE_PORT'], ['auth-port','AUTH_PORT']]) {
  const port = Number(values[option]);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port: ' + option);
  entries.push([key, port]);
}
if (new Set(entries.map(([, port])=>port)).size !== 3) throw Error('Public ports must be distinct');
entries.push(['ADMIN_PUBLIC_URL', 'http://localhost:' + values['admin-port']],
  ['SITE_PUBLIC_URL', 'http://localhost:' + values['site-port']],
  ['BETTER_AUTH_PUBLIC_URL', 'http://localhost:' + values['auth-port']],
  ['MINIO_ROOT_USER', 'morphix-storage']);
for (const key of ['REDIS_PASSWORD','MINIO_ROOT_PASSWORD','JWT_SECRET','CLIENT_USER_JWT_SECRET',
  'CRYPTO_SECRET','SERVICE_TOKEN_SECRET','OPTIMUS_INTERNAL_CALL_SECRET','AUTH_SECRET_ENCRYPTION_KEY',
  'BETTER_AUTH_SECRET','BETTER_AUTH_MANAGEMENT_KEY','BETTER_AUTH_BROKER_CLIENT_SECRET']) {
  entries.push([key, randomBytes(32).toString(key === 'AUTH_SECRET_ENCRYPTION_KEY' ? 'base64' : 'hex')]);
}
try {
  writeFileSync(resolve(values.output), entries.map(([key,value])=>key+'='+value).join('\n')+'\n', { mode: 0o600, flag: 'wx' });
  console.log('Created runtime configuration: ' + values.output + '. Secret values are not printed.');
} catch (error) {
  if (error.code === 'EEXIST') { console.error('Configuration already exists; it was not overwritten.'); process.exitCode=1; }
  else throw error;
}
