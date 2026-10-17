import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { OptimusServerSdk } from '@mosaic-base/server-sdk';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Bootstrap } from '@mosaic-base/shell';
import { createPortal } from './server.js';

async function main() {
  const apiBaseUrl = process.env.MOSAIC_API_URL;
  if (!apiBaseUrl) throw new Error('MOSAIC_API_URL must be configured');
  const appId = process.env.MOSAIC_APP_ID || 'mosaic-site';
  const loader = createNodeModuleLoader();
  let nodeConfig: Bootstrap | undefined;
  if (process.env.MOSAIC_SERVICE_KEY && process.env.MOSAIC_SERVICE_IDENTITY_SECRET) {
    const sdk = new OptimusServerSdk({ baseUrl: apiBaseUrl, serviceKey: process.env.MOSAIC_SERVICE_KEY, serviceIdentitySecret: process.env.MOSAIC_SERVICE_IDENTITY_SECRET });
    nodeConfig = (await sdk.getShellBootstrap<{ node: Bootstrap }>(appId)).node;
  }
  const port = Number(process.env.PORT || 8086), hostname = process.env.MOSAIC_LISTEN_HOST || '0.0.0.0';
  let render: Parameters<typeof createPortal>[0]['render'], close: (() => Promise<void>) | undefined;
  if (!process.env.MOSAIC_SITE_URL) {
    const require = createRequire(__filename);
    const directory = dirname(require.resolve('@mosaic-base/reference-site/package.json'));
    const next = createRequire(directory + '/package.json')('next');
    const app = next({ dir: directory, dev: process.argv.includes('--dev'), hostname, port, webpack: true });
    await app.prepare(); render = app.getRequestHandler(); close = () => app.close();
  }
  const server = createPortal({ apiBaseUrl, siteUrl: process.env.MOSAIC_SITE_URL, render,
    directoryHeaders: process.env.OPTIMUS_INTERNAL_CALL_SECRET ? { 'X-Optimus-Internal-Secret': process.env.OPTIMUS_INTERNAL_CALL_SECRET } : undefined,
    ...(nodeConfig?.bindings['auth.client'] ? { renew: async (requestHeaders: Headers) => {
      const selected = nodeConfig!.modules[nodeConfig!.bindings['auth.client']];
      const module = await loader.load(selected) as { renewServerSession: (options: { apiBaseUrl: string; requestHeaders: Headers }) => Promise<{ requestHeaders: Headers; setCookies: string[] }> };
      return module.renewServerSession({ apiBaseUrl, requestHeaders });
    } } : {}),
  });
  server.listen(port, hostname, () => console.log(`Mosaic Portal listening on ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    server.closeAllConnections(); server.close(() => { void close?.().finally(() => process.exit(0)); if (!close) process.exit(0); });
  });
}
void main().catch(() => { console.error('Mosaic Portal startup failed; check API, application configuration and renderer deployment'); process.exitCode = 1; });
