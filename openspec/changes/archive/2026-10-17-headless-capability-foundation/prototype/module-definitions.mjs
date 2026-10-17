/** Producer build catalog only. The runtime consumer never imports SDK implementation files. */
export const definitions = {
  shell: { source: 'shell', expose: './runtime' },
  http: { source: 'http', expose: './sdk' },
  storage: { source: 'storage', expose: './sdk' },
  messages: { source: 'messages', expose: './sdk' },
  customMessages: { source: 'custom-messages', expose: './sdk' },
  preferences: { source: 'preferences', expose: './sdk' },
  userPreferences: { source: 'user-preferences', expose: './sdk' },
  identity: { source: 'identity', expose: './sdk' },
  invalid: { source: 'invalid', expose: './sdk' },
};
export const remoteName = (key, target) => `mosaic_demo_${key}_${target}`;

export function initialConfig() {
  return {
    modules: Object.fromEntries(Object.entries(definitions).filter(([key]) => key !== 'preferences').map(([key, value]) => [key, {
      key, name: key, expose: value.expose, enabled: true,
      entries: { browser: `/mf/browser/${key}/mf-manifest.json`, node: `/mf/node/${key}/mf-manifest.json` },
    }])),
    apps: {
      website: { bindings: { 'platform.http': 'http', 'platform.storage': 'storage', 'i18n.messages': 'messages' } },
      workspace: { bindings: { 'platform.http': 'http', 'platform.storage': 'storage', 'i18n.messages': 'messages' } },
      reactdemo: { bindings: { 'platform.http': 'http', 'platform.storage': 'storage', 'i18n.messages': 'messages', 'auth.identity': 'identity', 'business.user-preferences': 'userPreferences' } },
      minimal: { bindings: { 'platform.http': 'http', 'i18n.messages': 'messages' } },
    },
  };
}

export function applicationConfig(saved, appId, target, origin) {
  const application = saved.apps[appId];
  if (!application) throw new Error('应用不存在');
  const modules = Object.fromEntries(Object.entries(saved.modules).map(([key, value]) => [key, {
    key, name: remoteName(key, target), entry: new URL(value.entries[target], origin).href,
    expose: value.expose, target, enabled: value.enabled,
  }]));
  return { appId, shell: modules.shell, bindings: { ...application.bindings }, modules };
}
