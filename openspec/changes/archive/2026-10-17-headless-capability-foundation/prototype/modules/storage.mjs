/** Browser KV or explicitly supplied per-request memory adapter; never a business database. */
export function createSdk({ appId, user, storageArea }) {
  const root = `mosaic-demo:${encodeURIComponent(appId)}:`;
  const userRoot = `${root}user:${user ? `id-${encodeURIComponent(user.id)}` : 'anonymous'}:`;
  function clearPrefix(prefix) {
    if (!storageArea) throw new Error('当前环境没有配置 storage');
    const keys = Array.from({ length: storageArea.length }, (_, index) => storageArea.key(index));
    for (const key of keys) if (key?.startsWith(prefix)) storageArea.removeItem(key);
  }
  function scope(namespace, personal = false) {
    const prefix = `${personal ? userRoot : `${root}public:`}${encodeURIComponent(namespace)}:`;
    function requireArea() { if (!storageArea) throw new Error('当前环境没有配置 storage'); }
    return {
      set(key, value, ttlMs) {
        requireArea();
        storageArea.setItem(prefix + key, JSON.stringify({ value, expiresAt: ttlMs == null ? null : Date.now() + ttlMs }));
      },
      get(key) {
        requireArea();
        const raw = storageArea.getItem(prefix + key);
        if (raw === null) return null;
        const item = JSON.parse(raw);
        if (item.expiresAt !== null && item.expiresAt <= Date.now()) {
          storageArea.removeItem(prefix + key);
          return null;
        }
        return item.value;
      },
      clear() { clearPrefix(prefix); },
      forUser() { return scope(namespace, true); },
    };
  }
  return { scope, clearUser: () => clearPrefix(userRoot) };
}
