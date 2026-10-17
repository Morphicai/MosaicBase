import { mkdirSync, writeFileSync, renameSync, chmodSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { defaultComposition } from './composition.mjs';
import { deriveIdentity } from './export-identity.mjs';

// Deployment-time provisioning; there is no HTTP endpoint for obtaining service secrets.
process.umask(0o077);
const root = resolve(import.meta.dirname, '../..');
if (process.env.MOSAIC_DEFAULT_COMPOSITION !== 'false') {
    const composition = defaultComposition(process.env);
    const file = '/tmp/mosaic-deployment-composition.json';
    writeFileSync(file, JSON.stringify(composition), { mode: 0o600 });
    process.env.MOSAIC_COMPOSITION_FILE = file;
    const directory = process.env.MOSAIC_BOOTSTRAP_IDENTITY_DIR;
    if (directory) {
        if (!process.env.SERVICE_TOKEN_SECRET) throw new Error('SERVICE_TOKEN_SECRET is required');
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        for (const app of composition.applications) {
            const secret = deriveIdentity(process.env.SERVICE_TOKEN_SECRET, app.ownerServiceKey);
            const consumer = join(directory, app.ownerServiceKey);
            mkdirSync(consumer, { recursive: true, mode: 0o700 });
            const target = join(consumer, 'secret'), pending = target + '.pending';
            writeFileSync(pending, secret, { mode: 0o600 }); chmodSync(pending, 0o600); renameSync(pending, target);
        }
    }
}
process.env.MOSAIC_NODE_MF_ROOT = resolve(root, 'mf/node');
await import(resolve(root, 'packages/optimus-api/dist/src/main.js'));
