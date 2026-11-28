import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultComposition } from './composition.mjs';
import { deriveIdentity } from './export-identity.mjs';

const [directory, withContent] = process.argv.slice(2);
const secret = process.env.SERVICE_TOKEN_SECRET;
if (!directory || !secret) throw new Error('Core dev profile must provide SERVICE_TOKEN_SECRET');
process.umask(0o077);
const composition = defaultComposition({
    MOSAIC_SITE_URL: process.env.MOSAIC_SITE_URL || 'http://127.0.0.1:8184',
    ...(withContent === 'content' && { MOSAIC_CONTENT_BLOG_BASE_URL: 'http://127.0.0.1:8108' }),
});
writeFileSync(join(directory, 'composition.json'), JSON.stringify(composition), { mode: 0o600 });
for (const serviceKey of composition.identities) {
    const target = join(directory, serviceKey);
    mkdirSync(target);
    writeFileSync(join(target, 'secret'), deriveIdentity(secret, serviceKey), { mode: 0o600 });
}
