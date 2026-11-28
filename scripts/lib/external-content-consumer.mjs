import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { copyKitDependencies, kitInstallConfiguration } from './app-generator.mjs';

const repository = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));

// Generate a disposable probe, including the app sources, entirely outside the checkout.
const routes = {
    'layout.jsx': `export default function Layout({ children }) {
    return <html lang="en"><body>{children}</body></html>;
}
`,
    'page.jsx': `import { notFound } from 'next/navigation';
import { ContentEntriesSDK, createMosaicClient } from '@mosaic-base/client-sdk';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }) {
    const { slug, locale, group } = await searchParams;
    if ([slug, locale, group].some(value => typeof value !== 'string' || !value)) notFound();
    const apiBaseUrl = process.env.MOSAIC_CONTENT_API_URL;
    if (!apiBaseUrl) throw new Error('MOSAIC_CONTENT_API_URL is required');
    const mosaic = createMosaicClient({ apiBaseUrl });
    const entries = new ContentEntriesSDK(mosaic.http);
    const [article, metadata] = await Promise.all([
        mosaic.article.getBySlug(slug, locale),
        entries.getMetadata(group, { locale }),
    ]);
    if (!article || !metadata) notFound();
    return <main lang={article.language}>
        <h1>{article.title}</h1>
        <p data-metadata-name={metadata.fieldLocales.name}>{metadata.data.name}</p>
        <p data-capacity={metadata.data.capacity}>{metadata.data.capacity}</p>
        {/* The public article SDK receives HTML sanitized and resolved by Core. */}
        <article dangerouslySetInnerHTML={{ __html: article.content || '' }} />
    </main>;
}
`,
    'health/route.js': `export function GET() {
    return new Response('ready');
}
`,
};

export async function startExternalContentConsumer({ kit, portal, port }) {
    const temp = realpathSync(tmpdir());
    assert.ok(temp !== repository && !temp.startsWith(repository + sep), 'Set TMPDIR to a location outside the Mosaic checkout');
    const dir = mkdtempSync(join(temp, 'mosaic-external-content-'));
    const env = {
        ...Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
        CI: 'true', NEXT_TELEMETRY_DISABLED: '1', MOSAIC_CONTENT_API_URL: new URL('/api', portal).href,
    };
    const voltaPnpm = join(homedir(), '.volta/bin/pnpm');
    const pnpm = existsSync(voltaPnpm) ? voltaPnpm : 'pnpm';
    env.PATH = [dirname(process.execPath), ...(pnpm === voltaPnpm ? [dirname(pnpm)] : []), env.PATH || ''].join(delimiter);
    let child, stopped;
    const dispose = async () => {
        if (child) {
            if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
            const timeout = AbortSignal.timeout(5000);
            const exited = await Promise.race([stopped.then(() => true), new Promise(resolve => {
                timeout.addEventListener('abort', () => resolve(false), { once: true });
            })]);
            if (!exited) { child.kill('SIGKILL'); await stopped; }
        }
        rmSync(dir, { recursive: true, force: true });
    };
    try {
        const manifest = copyKitDependencies(kit, join(dir, 'vendor/mosaic'));
        const { dependencies, overrides } = kitInstallConfiguration(manifest, './vendor/mosaic/');
        const pinned = name => {
            const version = manifest.toolchain[name];
            assert.match(version, /^\d+\.\d+\.\d+([-.][\w.-]+)?$/, `Kit pins ${name}`);
            return version;
        };
        const sdk = dependencies['@mosaic-base/client-sdk'];
        assert.ok(sdk, 'Kit includes ClientSDK');
        writeFileSync(join(dir, 'package.json'), JSON.stringify({
            name: 'external-content-consumer', private: true, packageManager: `pnpm@${pinned('pnpm')}`,
            dependencies: { '@mosaic-base/client-sdk': sdk, next: pinned('next'), react: pinned('react'), 'react-dom': pinned('react-dom') },
            pnpm: { overrides },
        }, null, 2) + '\n');
        env.NPM_CONFIG_USERCONFIG = join(dir, '.npmrc');
        writeFileSync(env.NPM_CONFIG_USERCONFIG, 'registry=https://registry.npmjs.org/\n');
        for (const [path, source] of Object.entries(routes)) {
            const file = join(dir, 'app', path);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, source);
        }
        const run = (...args) => execFileSync(pnpm, args, { cwd: dir, env, stdio: 'inherit', timeout: 180000 });
        const pnpmVersion = execFileSync(pnpm, ['--version'], { cwd: dir, env, encoding: 'utf8' }).trim();
        assert.equal(pnpmVersion, pinned('pnpm'), 'Independent install must use the Kit pnpm version');
        run('install', '--prefer-offline', '--ignore-scripts');
        const lock = readFileSync(join(dir, 'pnpm-lock.yaml'), 'utf8');
        assert.ok(lock.includes('file:vendor/mosaic/') && !lock.includes('workspace:') && !lock.includes(dir));
        run('install', '--frozen-lockfile', '--offline', '--ignore-scripts');
        run('exec', 'next', 'build', '--webpack');
        const require = createRequire(join(dir, 'package.json'));
        const entry = realpathSync(require.resolve('@mosaic-base/client-sdk'));
        assert.ok(entry.startsWith(dir + sep), 'SDK resolves inside the independent installation');

        const origin = `http://127.0.0.1:${port}`;
        child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)],
            { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
        stopped = once(child, 'close').catch(() => {});
        let log = '';
        const collect = chunk => { log = (log + String(chunk)).slice(-2000); };
        child.stdout.on('data', collect);
        child.stderr.on('data', collect);
        let ready = false;
        for (let attempt = 0; attempt < 60 && child.exitCode === null; attempt++) {
            const response = await fetch(origin + '/health', { signal: AbortSignal.timeout(1000) }).catch(() => null);
            if (response?.ok) { await response.body?.cancel(); ready = true; break; }
            await response?.body?.cancel();
            await delay(250);
        }
        assert.ok(ready, 'External production Next.js did not start: ' + log);
        console.log('PASS repository-external Next.js installed locked SDK tarballs and started its production build');
        return {
            async verify({ slug, locale, group, title, sourceName, seats }) {
                const query = new URLSearchParams({ slug, locale, group });
                const response = await fetch(origin + '/?' + query, { signal: AbortSignal.timeout(15000) });
                assert.equal(response.status, 200, `External SSR ${locale}: ${log}`);
                const html = await response.text();
                assert.ok(html.includes(`<h1>${title}</h1>`), `External SSR ${locale} article title`);
                assert.ok(html.includes(`data-metadata-name="${locale}">${sourceName}</p>`), `External SSR ${locale} metadata name`);
                assert.ok(html.includes(`data-capacity="${seats}">${seats}</p>`), `External SSR ${locale} published metadata`);
                assert.match(html, new RegExp(`<article>[\\s\\S]*?<span>${seats}</span>[\\s\\S]*?</article>`));
                assert.ok(!html.includes('data-mosaic-metadata'), 'External SSR receives resolved article HTML');
            },
            dispose,
        };
    } catch (error) {
        await dispose();
        throw error;
    }
}
