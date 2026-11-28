import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Only configured Core containers read the bundled data volume. The PostgreSQL
// superuser credential belongs to the database's own volume and is never mounted here.
export function loadBundledDatabases(env) {
    const directory = env.MOSAIC_BUNDLED_DATABASE_SECRETS_DIR;
    if (!directory) return;
    const secret = name => {
        const value = readFileSync(join(directory, name), 'utf8').trim();
        if (!/^[a-f0-9]{64}$/.test(value)) throw new Error(`Invalid bundled database credential file: ${name}`);
        return value;
    };
    const host = env.POSTGRES_HOST;
    const port = env.POSTGRES_PORT || '5432';
    if (!host || !/^[a-zA-Z0-9.-]+$/.test(host) || !/^\d+$/.test(port)) throw new Error('Invalid bundled PostgreSQL address');
    env.POSTGRES_USERNAME = 'mosaic_platform';
    env.POSTGRES_DATABASE = 'mosaic_platform';
    env.POSTGRES_PASSWORD = secret('platform-password');
    const content = new URL(`postgresql://${host}:${port}/mosaic_content`);
    content.username = 'mosaic_content';
    content.password = secret('content-password');
    env.MOSAIC_CONTENT_POSTGRES_URL = content.href;
    env.MOSAIC_CONTENT_SECRET = secret('content-secret');
}
