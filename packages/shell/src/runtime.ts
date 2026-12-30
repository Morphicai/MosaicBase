import { createManager } from './manager';
import { capabilityStorageKey, officialCapability } from './official';
import type { FactoryContext, HttpService, Shell, ShellOptions, StorageService } from './contracts';

/** This factory is delivered by the Shell MF; hosts import only adapters/types. */
export async function createShell(options: ShellOptions): Promise<Shell> {
  const { host, loadModule, report, loadTimeoutMs = 10_000 } = options;
  if (!Number.isFinite(loadTimeoutMs) || loadTimeoutMs <= 0) throw new Error('loadTimeoutMs must be positive');
  const bootstrap = structuredClone(options.bootstrap);
  const httpKey = officialCapability(bootstrap, 'mosaic.http');
  const storageKey = officialCapability(bootstrap, 'mosaic.storage');
  const navigationKey = officialCapability(bootstrap, 'mosaic.navigation');
  let http: HttpService | undefined, storage: StorageService | undefined;
  const manager = createManager({ bootstrap, loadModule, report, timeoutMs: loadTimeoutMs, contractMajors: host.contractMajors,
    contextFor(key, signal) {
      const common = { appId: bootstrap.appId, target: bootstrap.target, signal };
      if (key === httpKey) return { ...common, fetch: host.fetch, apiBaseUrl: host.apiBaseUrl };
      if (key === storageKey) return { ...common, storageArea: host.storageArea, subject: host.subject };
      return { ...common, contractMajor: bootstrap.modules[bootstrap.bindings[key]]?.contractMajor,
        http: http?.forContext({ ...(key === navigationKey ? {} : host.httpPolicies?.[key]), signal }),
        storage: storage?.scope(capabilityStorageKey(key), { signal }), options: host.capabilityOptions?.[key],
      } satisfies FactoryContext;
    },
  });
  try {
    if (bootstrap.bindings[httpKey]) http = await manager.getSdk(httpKey) as HttpService;
    if (host.storageArea && bootstrap.bindings[storageKey]) storage = await manager.getSdk(storageKey) as StorageService;
    return {
      appId: bootstrap.appId,
      getSdk: manager.getSdk as Shell['getSdk'],
      dispose: ({ forgetUser = false } = {}) => manager.dispose(async (key, sdk) => {
        if (forgetUser && key === storageKey) await (sdk as unknown as StorageService).clearUser();
      }),
    };
  } catch (error) {
    try { await manager.dispose(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'Shell startup and cleanup failed'); }
    throw error;
  }
}
