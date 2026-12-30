import 'server-only';
import { bindRegistryPair, getOfficialSdk, officialCapability, officialModule, startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Bootstrap, RegistryPair } from '@mosaic-base/shell/contracts';
import type {} from './contracts';
import { MosaicServerSdk } from '@mosaic-base/server-sdk';
import type { ServerAuthClient } from '@mosaic-base/auth-sdk';
import type { renewServerSession } from '@mosaic-base/auth-sdk';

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
    const sdk = new MosaicServerSdk({ baseUrl: apiBaseUrl, serviceKey: process.env.MOSAIC_SHELL_SERVICE_KEY,
      serviceIdentitySecret: process.env.MOSAIC_SHELL_SERVICE_IDENTITY_SECRET });
    return bindRegistryPair(await sdk.getRegistrySnapshot<RegistryPair>(undefined, { format: 3 }), appId);
  })();
  return startup;
}

export async function readPage(locale: string) {
  const configuration = await initializeShellHost();
  const shell = await startShell({ bootstrap: configuration.node, loader,
    host: { apiBaseUrl, capabilityOptions: { [officialCapability(configuration.node, 'mosaic.i18n')]: { cacheTtlMs: 0 } } } });
  try {
    const sdk = await getOfficialSdk(shell, configuration.node, 'mosaic.i18n');
    return { messages: await sdk.load(namespace, locale), bootstrap: configuration.browser, namespace };
  } finally { await shell.dispose(); }
}
export function apiTarget() {
  if (!apiBaseUrl) throw new Error('Shell example API is not configured');
  return apiBaseUrl;
}

export async function authNodeModule() {
  const { node } = await initializeShellHost();
  const definition = officialModule(node, 'mosaic.auth');
  if (!definition?.enabled) throw new Error('The Auth capability is unavailable');
  return loader.load(definition) as Promise<{ renewServerSession: typeof renewServerSession }>;
}

/** Private SDKs and Cookie policies live for this request only. */
export async function readAuthPage(requestHeaders: Headers) {
  const { node, browser } = await initializeShellHost();
  const realmKey = 'default-client';
  const authCapability = officialCapability(node, 'mosaic.auth');
  const cookie = requestHeaders.get('cookie');
  const shell = await startShell({ bootstrap: node, loader, host: { apiBaseUrl,
    httpPolicies: { [authCapability]: { headers: cookie ? { Cookie: cookie } : {} } },
    capabilityOptions: { [authCapability]: { realmKey } },
  } });
  try {
    const auth = await (shell.getSdk as (key: string) => Promise<ServerAuthClient>)(authCapability);
    const [session, config] = await Promise.all([auth.getUser(), auth.getConfig()]);
    return { bootstrap: browser, realmKey, initialConfig: config.data ?? undefined,
      initialState: { status: session.error ? 'unavailable' as const : session.data.user ? 'authenticated' as const : 'anonymous' as const,
        user: session.data?.user ?? null, realmKey } };
  } finally { await shell.dispose(); }
}
