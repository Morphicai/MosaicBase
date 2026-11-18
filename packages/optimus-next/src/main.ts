import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { OptimusServerSdk } from '@mosaic-base/server-sdk';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Bootstrap } from '@mosaic-base/shell';
import { createPortal } from './server.js';

async function main() {
  const apiBaseUrl = process.env.MOSAIC_API_URL;
  if (!apiBaseUrl) throw new Error('MOSAIC_API_URL must be configured');
  const appId = process.env.MOSAIC_APP_ID || 'mosaic-site';
  const loader = createNodeModuleLoader();
  const identitySecret = process.env.MOSAIC_SERVICE_IDENTITY_SECRET || (process.env.MOSAIC_SERVICE_IDENTITY_SECRET_FILE ? readFileSync(process.env.MOSAIC_SERVICE_IDENTITY_SECRET_FILE, 'utf8').trim() : undefined);
  let configuration: Promise<Bootstrap> | undefined;
  const sdk = process.env.MOSAIC_SERVICE_KEY && identitySecret ? new OptimusServerSdk({ baseUrl: apiBaseUrl, serviceKey: process.env.MOSAIC_SERVICE_KEY, serviceIdentitySecret: identitySecret }) : undefined;
  function nodeConfig() {
    configuration ??= sdk!.getShellBootstrap<{ node: Bootstrap }>(appId).then(value => value.node).catch(error => { configuration = undefined; throw error; });
    return configuration;
  }
  const port = Number(process.env.PORT || 8086), hostname = process.env.MOSAIC_LISTEN_HOST || '0.0.0.0';
  let render: Parameters<typeof createPortal>[0]['render'], upgrade: Parameters<typeof createPortal>[0]['upgrade'], close: (() => Promise<void>) | undefined;
  if (!process.env.MOSAIC_SITE_URL) {
    const require = createRequire(__filename);
    const directory = dirname(require.resolve('@mosaic-base/default-site/package.json'));
    const next = createRequire(directory + '/package.json')('next');
    const app = next({ dir: directory, dev: process.argv.includes('--dev'), hostname, port, webpack: true });
    await app.prepare(); render = app.getRequestHandler(); upgrade = app.getUpgradeHandler(); close = () => app.close();
  }
  const server = createPortal({ apiBaseUrl, publicUrl: process.env.MOSAIC_PORTAL_PUBLIC_URL, siteUrl: process.env.MOSAIC_SITE_URL, render, upgrade,
    directoryHeaders: process.env.OPTIMUS_INTERNAL_CALL_SECRET ? { 'X-Optimus-Internal-Secret': process.env.OPTIMUS_INTERNAL_CALL_SECRET } : undefined,
    ...(sdk ? { renew: async (requestHeaders: Headers) => {
      const config = await nodeConfig();
      const selected = config.modules[config.bindings['auth.client']];
      if (!selected) return { requestHeaders, setCookies: [] };
      const module = await loader.load(selected) as { renewServerSession: (options: { apiBaseUrl: string; requestHeaders: Headers }) => Promise<{ requestHeaders: Headers; setCookies: string[] }> };
      return module.renewServerSession({ apiBaseUrl, requestHeaders });
    } } : {}),
  });
  server.listen(port, hostname, () => console.log(`Mosaic Portal listening on ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    server.closeAllConnections(); server.close(() => { void close?.().finally(() => process.exit(0)); if (!close) process.exit(0); });
  });
}
void main().catch((error) => { console.error('Mosaic Portal startup failed; check API, application configuration and renderer deployment'); console.error(error); process.exitCode = 1; });
