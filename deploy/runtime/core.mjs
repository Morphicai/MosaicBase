import { mkdirSync, mkdtempSync, writeFileSync, renameSync, rmSync, chmodSync, chownSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { defaultComposition } from './composition.mjs';
import { deriveIdentity } from './export-identity.mjs';
import { loadBundledDatabases } from './database.mjs';

// Deployment-time provisioning; there is no HTTP endpoint for obtaining service secrets.
process.umask(0o077);
const root = resolve(import.meta.dirname, '../..');
loadBundledDatabases(process.env);
// 生产模式要求内容引擎启用（PostgreSQL），但平台库可以是 SQLite/MySQL/PostgreSQL
if (process.env.NODE_ENV === 'production' && (
    !process.env.MOSAIC_CONTENT_POSTGRES_URL || !process.env.MOSAIC_CONTENT_SECRET || process.env.MOSAIC_PAYLOAD_SQLITE_PILOT_DIR
)) {
    throw new Error('Production Core requires the PostgreSQL content profile');
}
if (process.env.MOSAIC_DEFAULT_COMPOSITION !== 'false') {
    const composition = defaultComposition(process.env);
    const file = '/tmp/mosaic-deployment-composition.json';
    const staging = mkdtempSync('/tmp/mosaic-deployment-');
    try {
        const pending = join(staging, 'composition.json');
        writeFileSync(pending, JSON.stringify(composition), { mode: 0o600 });
        if (process.getuid?.() === 0) chownSync(pending, 1000, 1000);
        renameSync(pending, file);
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
    process.env.MOSAIC_COMPOSITION_FILE = file;
    const directory = process.env.MOSAIC_BOOTSTRAP_IDENTITY_DIR;
    if (directory) {
        if (!process.env.SERVICE_TOKEN_SECRET) throw new Error('SERVICE_TOKEN_SECRET is required');
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        for (const key of composition.identities) {
            const secret = deriveIdentity(process.env.SERVICE_TOKEN_SECRET, key);
            const consumer = join(directory, key);
            mkdirSync(consumer, { recursive: true, mode: 0o700 });
            const target = join(consumer, 'secret'), pending = target + '.pending';
            writeFileSync(pending, secret, { mode: 0o600 }); chmodSync(pending, 0o600); renameSync(pending, target);
            if (key === 'order-service' || key === 'commerce-mock') {
                const gatewayKey = join(consumer, 'gateway-secret');
                const gatewayPending = gatewayKey + '.pending';
                writeFileSync(gatewayPending, deriveIdentity(process.env.GATEWAY_CONTEXT_SECRET || process.env.SERVICE_TOKEN_SECRET, key), { mode: 0o600 });
                renameSync(gatewayPending, gatewayKey);
                if (process.getuid?.() === 0) {
                    for (const path of [consumer, target, gatewayKey]) chownSync(path, 1000, 1000);
                }
            }
        }
    }
}
process.env.MOSAIC_MF_OFFICIAL_ROOT ||= resolve(root, 'mf/official');
process.env.MOSAIC_MF_STORE ||= '/data/sqlite/mf-artifacts';

// The canonical Compose image starts this wrapper as root so mounted volumes can be
// initialized. Derived files are written above; fix only their fixed directories,
// then run the actual Nest process as the unprivileged node user.
if (process.getuid?.() === 0) {
    for (const path of ['/data/sqlite', '/data/media', '/data/identities/oauth', '/data/identities/mosaic-portal', '/data/identities/mosaic-default-site', '/data/identities/zone-content']) {
        if (!existsSync(path)) continue;
        chownSync(path, 1000, 1000);
        if (path === '/data/sqlite' && existsSync('/data/sqlite/mf-artifacts')) execFileSync('chown', ['-R', '1000:1000', '/data/sqlite/mf-artifacts']);
        chmodSync(path, 0o700);
        for (const file of ['secret', 'jwks.json']) {
            const target = join(path, file);
            if (existsSync(target)) { chownSync(target, 1000, 1000); chmodSync(target, 0o600); }
        }
    }
    process.setgid(1000);
    process.setuid(1000);
}
await import(resolve(root, 'packages/core/dist/src/main.js'));
