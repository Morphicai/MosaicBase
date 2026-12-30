import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { MosaicServerSdk } from '@mosaic-base/server-sdk';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import { bindRegistryPair, officialModule } from '@mosaic-base/shell/bootstrap';
import type { Bootstrap, RegistryPair } from '@mosaic-base/shell';
import { createPortal } from './server.js';

async function main() {
  const apiBaseUrl = process.env.MOSAIC_API_URL;
  if (!apiBaseUrl) throw new Error('MOSAIC_API_URL must be configured');
  const appId = process.env.MOSAIC_APP_ID || 'mosaic-portal';
  const loader = createNodeModuleLoader();
  const identitySecret = process.env.MOSAIC_SERVICE_IDENTITY_SECRET || (process.env.MOSAIC_SERVICE_IDENTITY_SECRET_FILE ? readFileSync(process.env.MOSAIC_SERVICE_IDENTITY_SECRET_FILE, 'utf8').trim() : undefined);
  let configuration: Promise<Bootstrap> | undefined;
  const sdk = process.env.MOSAIC_SERVICE_KEY && identitySecret ? new MosaicServerSdk({ baseUrl: apiBaseUrl, serviceKey: process.env.MOSAIC_SERVICE_KEY, serviceIdentitySecret: identitySecret }) : undefined;
  function nodeConfig() {
    configuration ??= sdk!.getRegistrySnapshot<RegistryPair>(undefined, { format: 3 }).then(value => bindRegistryPair(value, appId).node).catch(error => { configuration = undefined; throw error; });
    return configuration;
  }
  const port = Number(process.env.PORT || 8086), hostname = process.env.MOSAIC_LISTEN_HOST || '0.0.0.0';
  let render: Parameters<typeof createPortal>[0]['render'], upgrade: Parameters<typeof createPortal>[0]['upgrade'], close: (() => Promise<void>) | undefined;
  // Source-only convenience for development and isolated fixtures. Production uses an HTTP upstream.
  if (!process.env.MOSAIC_SITE_URL && (process.argv.includes('--dev') || process.argv.includes('--embedded-site'))) {
    const require = createRequire(__filename);
    const directory = dirname(require.resolve('@mosaic-base/default-site/package.json'));
    const next = createRequire(directory + '/package.json')('next');
    const app = next({ dir: directory, dev: process.argv.includes('--dev'), hostname, port, webpack: true });
    await app.prepare(); render = app.getRequestHandler(); upgrade = app.getUpgradeHandler(); close = () => app.close();
  }
  const server = createPortal({ apiBaseUrl, publicUrl: process.env.MOSAIC_PORTAL_PUBLIC_URL, siteUrl: process.env.MOSAIC_SITE_URL, render, upgrade,
    multiDomain: process.env.MOSAIC_PORTAL_MULTI_DOMAIN === 'true',
    routingSecret: process.env.MOSAIC_PORTAL_ROUTING_SECRET,
    trustProxy: process.env.MOSAIC_PORTAL_TRUST_PROXY === 'true',
    directoryHeaders: process.env.MOSAIC_INTERNAL_CALL_SECRET ? { 'X-Mosaic-Internal-Secret': process.env.MOSAIC_INTERNAL_CALL_SECRET } : undefined,
    ...(sdk ? { renew: async (requestHeaders: Headers) => {
      const config = await nodeConfig();
      const selected = officialModule(config, 'mosaic.auth');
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
