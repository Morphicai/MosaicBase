import 'server-only';
import { startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Bootstrap, Target } from '@mosaic-base/shell/contracts';
import type {} from './contracts';
import { OptimusServerSdk } from '@mosaic-base/server-sdk';

const apiBaseUrl = process.env.MOSAIC_SHELL_API_URL;
const namespace = process.env.MOSAIC_SHELL_NAMESPACE || 'portal';
const appId = process.env.MOSAIC_SHELL_APP_ID || 'shell-example';
let startup: Promise<{ browser: Bootstrap; node: Bootstrap }> | undefined;
const loader = createNodeModuleLoader();

// One configuration per Node host; user SDK instances remain per request.
export function initializeShellHost() {
  startup ??= (async () => {
    if (!apiBaseUrl || !process.env.MOSAIC_SHELL_SERVICE_KEY || !process.env.MOSAIC_SHELL_SERVICE_IDENTITY_SECRET)
      throw new Error('Shell host API and service identity must be configured');
    const sdk = new OptimusServerSdk({ baseUrl: apiBaseUrl, serviceKey: process.env.MOSAIC_SHELL_SERVICE_KEY,
      serviceIdentitySecret: process.env.MOSAIC_SHELL_SERVICE_IDENTITY_SECRET });
    const response = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/internal/shell/${encodeURIComponent(appId)}/bootstrap`, {
      headers: { Authorization: `Bearer ${sdk.getServiceToken()}`, 'x-optimus-audience': 'optimus-internal' }, cache: 'no-store', signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Node bootstrap HTTP ${response.status}`);
    const result = await response.json();
    if (result.code !== 200 || result.data?.node?.appId !== appId || result.data?.browser?.appId !== appId) throw new Error('Invalid Node bootstrap');
    return result.data;
  })();
  return startup;
}

export async function readPage(locale: string) {
  const configuration = await initializeShellHost();
  const shell = await startShell({ bootstrap: configuration.node, loader,
    host: { apiBaseUrl, capabilityOptions: { 'i18n.messages': { cacheTtlMs: 0 } } } });
  try {
    const sdk = await shell.getSdk('i18n.messages');
    return { messages: await sdk.load(namespace, locale), bootstrap: configuration.browser, namespace };
  } finally { await shell.dispose(); }
}
export function apiTarget() {
  if (!apiBaseUrl) throw new Error('Shell example API is not configured');
  return apiBaseUrl;
}
