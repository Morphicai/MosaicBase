import { lazy } from 'react';

export function createPanelRegistry() {
  const panels = new Map();
  const values = new Map();
  return {
    register(providerKind, panelKey, component, connectionValues) {
      if (!/^[a-z][a-z0-9-]{0,63}$/.test(providerKind) || !/^[a-z][a-z0-9-]{0,63}$/.test(panelKey) || !component) throw new Error('管理面板注册无效');
      const key = providerKind + ':' + panelKey;
      if (panels.has(key)) throw new Error('管理面板重复注册：' + key);
      panels.set(key, component);
      if (connectionValues) values.set(providerKind, connectionValues);
    },
    get: (providerKind, panelKey) => panels.get(providerKind + ':' + panelKey) || null,
    connectionValues: (providerKind, config) => values.has(providerKind) ? values.get(providerKind)(config) : config,
  };
}
export const providerPanels = createPanelRegistry();
providerPanels.register('supabase', 'supabase-connect', lazy(() => import('./SupabaseConnect')));
providerPanels.register('auth0', 'auth0-connect', lazy(() => import('./OidcConnect')));
providerPanels.register('better-auth', 'better-auth-connect', lazy(() => import('./BetterAuthConnect')), config => ({ ...config, serviceUrl: String(config.issuer || '').replace(/\/api\/auth\/?$/, '') }));
providerPanels.register('oidc', 'oidc-connect', lazy(() => import('./OidcConnect')));
providerPanels.register('username-password', 'native-connect', lazy(() => import('../SourceFields')), config => ({
  allowUsername: (config.loginIdentifiers || ['username']).includes('username'), allowEmail: false, allowPhone: false,
  registrationEnabled: config.registrationEnabled === true, minimumPasswordLength: config.password?.minimumLength || 8, maximumPasswordLength: config.password?.maximumLength || 128,
}));

export function safeDashboardUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.toString() : null;
  } catch { return null; }
}
