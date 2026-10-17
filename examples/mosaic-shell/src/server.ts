import 'server-only';
import { startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Bootstrap, Target } from '@mosaic-base/shell/contracts';
import type {} from './contracts';

function configuration(target: Target, origin: string): Bootstrap {
  const entry = (producer: string) => new URL(`/mf/${producer}/mf-manifest.json`, origin).href;
  return {
    appId: 'shell-example', target, shell: 'shell',
    bindings: { 'platform.http': 'http', 'i18n.messages': 'i18n' },
    modules: {
      shell: { key: 'shell', target, entry: entry('shell'), expose: './runtime', enabled: true },
      http: { key: 'http', target, entry: entry('shell'), expose: './http', enabled: true },
      i18n: { key: 'i18n', target, entry: entry('i18n'), expose: './sdk', enabled: true },
    },
  };
}
const publicUrl = process.env.MOSAIC_SHELL_PUBLIC_URL;
const nodeMfUrl = process.env.MOSAIC_SHELL_NODE_MF_ORIGIN;
const apiBaseUrl = process.env.MOSAIC_SHELL_API_URL;
const namespace = process.env.MOSAIC_SHELL_NAMESPACE || 'portal';
// One explicit startup selection, not per-request mutable management config.
const startup = publicUrl && nodeMfUrl && apiBaseUrl ? {
  browser: configuration('browser', publicUrl), node: configuration('node', nodeMfUrl), apiBaseUrl,
} : null;
const loader = createNodeModuleLoader();

export async function readPage(locale: string) {
  if (!startup) throw new Error('Set MOSAIC_SHELL_PUBLIC_URL, MOSAIC_SHELL_NODE_MF_ORIGIN and MOSAIC_SHELL_API_URL');
  const shell = await startShell({ bootstrap: startup.node, loader,
    host: { apiBaseUrl: startup.apiBaseUrl, capabilityOptions: { 'i18n.messages': { cacheTtlMs: 0 } } } });
  try {
    const sdk = await shell.getSdk('i18n.messages');
    return { messages: await sdk.load(namespace, locale), bootstrap: startup.browser, namespace };
  } finally { await shell.dispose(); }
}
export function apiTarget() {
  if (!startup) throw new Error('Shell example API is not configured');
  return startup.apiBaseUrl;
}
