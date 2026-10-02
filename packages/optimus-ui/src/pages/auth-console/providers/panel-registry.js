import { lazy } from 'react';

export function createPanelRegistry() {
  const panels = new Map();
  return {
    register(providerKind, panelKey, component) {
      if (!/^[a-z][a-z0-9-]{0,63}$/.test(providerKind) || !/^[a-z][a-z0-9-]{0,63}$/.test(panelKey) || !component) throw new Error('管理面板注册无效');
      const key = providerKind + ':' + panelKey;
      if (panels.has(key)) throw new Error('管理面板重复注册：' + key);
      panels.set(key, component);
    },
    get: (providerKind, panelKey) => panels.get(providerKind + ':' + panelKey) || null,
  };
}
export const providerPanels = createPanelRegistry();
providerPanels.register('supabase', 'supabase-auth', lazy(() => import('./SupabaseSettings')));

export function safeDashboardUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.toString() : null;
  } catch { return null; }
}
