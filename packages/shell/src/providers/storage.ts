import type { ScopedStorage, StorageArea, StorageService, Subject } from '../contracts';

export function createSdk({ appId, subject, storageArea, signal }: {
  appId: string; subject?: Subject; storageArea?: StorageArea; signal?: AbortSignal;
}): StorageService {
  const root = `mosaic:${encodeURIComponent(appId)}:`;
  const user = `${root}user:${encodeURIComponent(subject?.realmKey ?? 'default')}:${subject?.userId == null ? 'anonymous' : `id-${encodeURIComponent(subject.userId)}`}:`;
  let closed = false;
  function area(viewSignal?: AbortSignal) {
    signal?.throwIfAborted(); viewSignal?.throwIfAborted();
    if (closed) throw new Error('Storage scope is closed');
    if (!storageArea) throw new Error('No storage adapter for this environment');
    return storageArea;
  }
  function clearPrefix(prefix: string, viewSignal?: AbortSignal) {
    const target = area(viewSignal);
    const keys = Array.from({ length: target.length }, (_, index) => target.key(index));
    for (const key of keys) if (key?.startsWith(prefix)) target.removeItem(key);
  }
  function scope(capability: string, { signal: viewSignal }: { signal?: AbortSignal } = {}, personal = false): ScopedStorage {
    const prefix = `${personal ? user : `${root}public:`}${encodeURIComponent(capability)}:`;
    return {
      get<T>(key: string): T | null {
        const target = area(viewSignal), raw = target.getItem(prefix + key);
        if (raw === null) return null;
        const item = JSON.parse(raw);
        if (item.expiresAt !== null && item.expiresAt <= Date.now()) { target.removeItem(prefix + key); return null; }
        return item.value as T;
      },
      set(key, value, ttlMs) {
        if (value === undefined || (ttlMs !== undefined && (!Number.isFinite(ttlMs) || ttlMs < 0))) throw new Error('Invalid storage value or TTL');
        area(viewSignal).setItem(prefix + key, JSON.stringify({ value, expiresAt: ttlMs === undefined ? null : Date.now() + ttlMs }));
      },
      clear: () => clearPrefix(prefix, viewSignal),
      forUser: () => scope(capability, { signal: viewSignal }, true),
    };
  }
  return { scope, clearUser: () => clearPrefix(user), dispose: () => { closed = true; } };
}
