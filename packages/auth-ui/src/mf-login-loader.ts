import type { AuthCustomUiDescriptor } from '@mosaic-base/auth-sdk';
import type { ProviderLoginComponent, ProviderLoginProps } from './login-ui-registry';

export interface MountableAuthRemote {
  mount(element: HTMLElement, props: ProviderLoginProps): () => void;
}

export type LoadedMfAuthRemote =
  | { kind: 'mountable'; remote: MountableAuthRemote }
  | { kind: 'component'; Component: ProviderLoginComponent };

function containerNameFor(producer: string): string {
  const bytes = new TextEncoder().encode(producer);
  return 'ext_' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') + '_browser';
}

async function readJson(url: string, cache: RequestCache = 'no-store'): Promise<any> {
  const response = await fetch(url, {
    credentials: 'omit',
    cache,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('Sign-in module unavailable');
  return response.json();
}

const cache = new Map<string, Promise<LoadedMfAuthRemote>>();
const registeredEntries = new Map<string, string>();
let runtimePromise: Promise<ReturnType<typeof import('@module-federation/runtime').createInstance>> | null = null;

function getRuntime() {
  runtimePromise ??= import('@module-federation/runtime').then(({ createInstance }) =>
    createInstance({ name: 'mosaic_auth_ui', remotes: [] }),
  );
  return runtimePromise;
}

async function resolveRemote(mfCapability: string, mfExpose: string): Promise<LoadedMfAuthRemote> {
  if (typeof window === 'undefined') throw new Error('MF login requires a browser');
  const { code, data } = await readJson('/api/public/mf/registry?format=3', 'no-store');
  const definition = data?.capabilities?.[mfCapability];
  if (
    code !== 200 ||
    data?.target !== 'browser' ||
    definition?.enabled !== true ||
    definition.key !== mfCapability ||
    typeof definition.producer !== 'string' ||
    definition.contractMajor !== 1 ||
    definition.target !== 'browser' ||
    definition.expose !== mfExpose ||
    typeof definition.entry !== 'string' ||
    !/^\/mf\/[a-f0-9]{64}\/mf-manifest\.json$/.test(definition.entry)
  ) {
    throw new Error('No compatible sign-in module registered');
  }

  const container = containerNameFor(definition.producer);
  const entry = new URL(definition.entry, window.location.origin).href;
  const manifest = await readJson(entry, 'force-cache');
  if (manifest?.metaData?.globalName !== container) {
    throw new Error('Unexpected sign-in module');
  }

  const runtime = await getRuntime();
  const previous = registeredEntries.get(container);
  if (previous && previous !== entry) {
    throw new Error('MF entry changed; refresh browser to load the updated sign-in module');
  }
  if (!previous) {
    runtime.registerRemotes([{ name: container, entry }]);
    registeredEntries.set(container, entry);
  }
  const exposePath = mfExpose.replace(/^\.\//, '');
  const mod = await runtime.loadRemote<any>(`${container}/${exposePath}`);
  if (typeof mod?.mount === 'function') {
    return { kind: 'mountable', remote: mod as MountableAuthRemote };
  }
  if (typeof mod?.default === 'function') {
    return { kind: 'component', Component: mod.default as ProviderLoginComponent };
  }
  throw new Error('Invalid sign-in module');
}

export function loadMfLoginRemote(descriptor: AuthCustomUiDescriptor): Promise<LoadedMfAuthRemote> {
  const capability = descriptor.mfCapability;
  const expose = descriptor.mfExpose;
  if (!capability || !expose) return Promise.reject(new Error('Missing MF capability or expose'));
  const key = `${capability}::${expose}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = resolveRemote(capability, expose).catch(error => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
  }
  return pending;
}

export function preloadMfLoginRemote(descriptor?: AuthCustomUiDescriptor): void {
  if (typeof window === 'undefined' || !descriptor?.mfCapability || !descriptor?.mfExpose) return;
  void loadMfLoginRemote(descriptor).catch(() => {
    // Explicit sign-in retries a failed preload.
  });
}
