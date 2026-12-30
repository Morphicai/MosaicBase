import { createInstance } from '@module-federation/runtime';
import type { Bootstrap, LoadModule, RegistryPair, RegistrySnapshot, Shell, ShellOptions, Target } from './contracts';
import { assertRegistryNamespace, expectedOfficialContainer, officialCapability, registryGeneration } from './official';
export { getOfficialSdk, officialCapability, officialModule } from './official';
export { createBrowserLocaleHost, fallbackLocale, readRequestLocale } from './locale';

/** Adapts the official MF runtime; never holds application SDK/user instances. */
export function createModuleLoader({ target, timeoutMs = 10_000, plugins = [] }: {
  target: Target; timeoutMs?: number; plugins?: Parameters<typeof createInstance>[0]['plugins'];
}): { load: LoadModule } {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs must be positive');
  const runtime = createInstance({ name: `mosaic_host_${target}`, remotes: [], plugins });
  const entries = new Map<string, string>(), loaded = new Set<string>(), failed = new Set<string>();
  const pending = new Map<string, Promise<unknown>>();
  const names = new Map<string, Promise<string>>();
  function producerName(entry: string): Promise<string> {
    if (!names.has(entry)) {
      const result = fetch(entry, { credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) }).then(async response => {
        if (!response.ok) throw new Error(`MF manifest HTTP ${response.status}`);
        const manifest = await response.json();
        const name = manifest.metaData?.globalName;
        if (typeof name !== 'string' || !name) throw new Error('MF manifest has no producer name');
        return name;
      }).catch(error => { if (names.get(entry) === result) names.delete(entry); throw error; });
      names.set(entry, result);
    }
    return names.get(entry)!;
  }
  const load: LoadModule = definition => {
    if (!definition?.enabled || definition.target !== target) return Promise.reject(new Error('Invalid or disabled MF for this target'));
    const entry = new URL(definition.entry, typeof location === 'undefined' ? undefined : location.href).href;
    const id = `${entry}#${definition.expose}`;
    const expectedName = expectedOfficialContainer(definition.producer, target);
    const pendingKey = JSON.stringify([id, expectedName]);
    if (pending.has(pendingKey)) return pending.get(pendingKey)!;
    let name: string | undefined, timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`MF loading timed out: ${definition.key}`)), timeoutMs); });
    const work = Promise.resolve().then(async () => {
      // Node's producer chunk loader identifies its container by manifest globalName.
      // Registry keys are arbitrary aliases; never infer the producer name from them.
      const actualName = await producerName(entry);
      if (expectedName && actualName !== expectedName) throw new Error('Unexpected official MF container');
      name = actualName;
      const previous = entries.get(name);
      if (previous && previous !== entry) throw new Error('MF entry changed; refresh browser or restart Node host');
      if (!previous || (failed.has(name) && !loaded.has(name))) {
        runtime.registerRemotes([{ name, entry }], { force: Boolean(previous) });
        entries.set(name, entry); failed.delete(name);
      }
      return runtime.loadRemote(`${name}/${definition.expose.replace(/^\.\//, '')}`);
    });
    const result = Promise.race([work, timeout]).then(module => {
      if (!module) throw new Error(`MF returned no module: ${definition.key}`);
      loaded.add(name!); return module;
    }).catch(error => { if (name) failed.add(name); names.delete(entry); throw error; }).finally(() => {
      clearTimeout(timer);
      if (pending.get(pendingKey) === result) pending.delete(pendingKey);
    });
    pending.set(pendingKey, result);
    return result;
  };
  return { load };
}

export async function startShell(options: Omit<ShellOptions, 'loadModule'> & { loader: { load: LoadModule } }): Promise<Shell> {
  const { bootstrap, loader } = options;
  const generation = registryGeneration(bootstrap);
  assertRegistryNamespace(generation, Object.keys(bootstrap.modules));
  if ((bootstrap.generation !== undefined || bootstrap.shell.startsWith('mosaic.')) &&
      bootstrap.shell !== officialCapability(bootstrap, 'mosaic.shell')) throw new Error('Mixed official MF generations');
  const definition = bootstrap.modules[bootstrap.shell];
  if (!definition || definition.target !== bootstrap.target || !definition.enabled) throw new Error('Shell entry is not configured');
  if (definition.contractMajor != null && definition.contractMajor !== 1) throw new Error('Unsupported Shell startup contract');
  const module = await loader.load(definition) as { createShell?: (options: ShellOptions) => Promise<Shell> };
  if (typeof module?.createShell !== 'function') throw new Error('Shell MF must export createShell');
  return module.createShell({ ...options, loadModule: loader.load });
}

/** App identity belongs to the host; computed runtime aliases contain no service configuration. */
export function bindRegistry(snapshot: RegistrySnapshot, appId: string, target: Target = snapshot?.target): Bootstrap {
  if (!Number.isSafeInteger(snapshot?.revision) || snapshot.revision < 1 || snapshot.target !== target ||
      !['browser', 'node'].includes(target) || !snapshot.capabilities || Array.isArray(snapshot.capabilities) ||
      typeof snapshot.capabilities !== 'object') throw new Error('Invalid registry snapshot');
  const generation = registryGeneration(snapshot);
  const shell = officialCapability(snapshot, 'mosaic.shell');
  const modules = snapshot.capabilities;
  if (!Object.hasOwn(modules, shell)) throw new Error('Invalid registry snapshot');
  assertRegistryNamespace(generation, Object.keys(modules));
  return { appId, target, revision: snapshot.revision, generation, shell, modules,
    bindings: Object.fromEntries(Object.keys(modules).filter(key => key !== shell).map(key => [key, key])) };
}

export function bindRegistryPair(pair: RegistryPair, appId: string) {
  if (!pair?.node || !pair?.browser || pair.node.revision !== pair.browser.revision) throw new Error('Mixed registry revisions');
  if (registryGeneration(pair.node) !== registryGeneration(pair.browser)) throw new Error('Mixed official MF generations');
  return { node: bindRegistry(pair.node, appId, 'node'), browser: bindRegistry(pair.browser, appId, 'browser') };
}

async function readRegistry(apiBaseUrl: string, request: typeof fetch, format: 2 | 3): Promise<RegistrySnapshot> {
  const response = await request(apiBaseUrl.replace(/\/$/, '') + '/public/mf/registry?format=' + format, {
    credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Bootstrap HTTP ${response.status}`);
  const envelope = await response.json();
  if (envelope.code !== 200 || !envelope.data) throw new Error('Invalid browser bootstrap');
  const bootstrap = bindRegistry(envelope.data, 'browser-document', 'browser');
  if (format === 2 && bootstrap.generation !== 'legacy' || format === 3 && envelope.data.generation === undefined)
    throw new Error('Unexpected browser projection generation');
  return envelope.data;
}

/** Read the legacy names and the selected legacy navigation contract. */
export function readBrowserRegistry(apiBaseUrl: string, request: typeof fetch = fetch): Promise<RegistrySnapshot> {
  return readRegistry(apiBaseUrl, request, 2);
}

/** Pin the selected generation for a new document. During rollback it can be legacy. */
export function readSelectedBrowserRegistry(apiBaseUrl: string, request: typeof fetch = fetch): Promise<RegistrySnapshot> {
  return readRegistry(apiBaseUrl, request, 3);
}

export interface BrowserBootstrapOptions {
  /** Format 2 pins legacy IDs. Format 3 pins the selected official generation. */
  format: 2 | 3;
  apiBaseUrl?: string;
  fetch?: typeof fetch;
}

/** Read once per browser-only document. Rendered documents should supply their pinned projection. */
export async function readPublicBootstrap(appId: string, request: typeof fetch | BrowserBootstrapOptions = fetch): Promise<Bootstrap> {
  if (typeof request !== 'function') {
    if (request.format !== 2 && request.format !== 3) throw new Error('Unsupported browser projection format');
    return bindRegistry(await readRegistry(request.apiBaseUrl ?? '/api', request.fetch ?? fetch, request.format), appId, 'browser');
  }
  // Old documents depend on the unversioned navigation contract.
  const response = await request('/api/public/mf/registry', { credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error(`Bootstrap HTTP ${response.status}`);
  const envelope = await response.json();
  if (envelope.code !== 200 || !envelope.data) throw new Error('Invalid browser bootstrap');
  const bootstrap = bindRegistry(envelope.data, appId, 'browser');
  if (bootstrap.generation !== 'legacy') throw new Error('Unexpected browser projection generation');
  return bootstrap;
}
