import { createManager } from './mf-manager.mjs';

/** This factory is itself exposed by Shell's real remoteEntry.js. */
export async function createShell({ config, host, loadModule, report }) {
  const baseContext = { ...host, appId: config.appId };
  let http, storage;
  const manager = createManager({
    config, loadModule, report,
    context: capability => ({
      ...baseContext,
      http,
      storage: storage?.scope(capability),
    }),
  });
  try {
    // Explicit order. The MF loader does not use this replaceable HTTP capability.
    if (config.bindings['platform.http']) http = await manager.getSdk('platform.http');
    if (config.bindings['platform.storage']) storage = await manager.getSdk('platform.storage');
    return {
      appId: config.appId,
      getSdk: manager.getSdk,
      dispose: manager.dispose,
    };
  } catch (error) {
    await manager.dispose().catch(() => {});
    throw error;
  }
}
