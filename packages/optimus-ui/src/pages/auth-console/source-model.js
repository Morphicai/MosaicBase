export const reasonText = (code) => {
  const messages = {
    method_trial_required: '配置已保存，完成一次试登录后即可发布。',
    upstream_method_disabled: '供应商已关闭此方式。请在供应商侧开启，再同步状态。',
    management_check_stale: '此项目要求最新管理检查，请先同步上游状态。',
    runtime_client_secret_missing: '请补充登录应用的 Client Secret。',
    runtime_publishable_key_missing: '请补充 Supabase Publishable Key。',
    'OIDC Connection config is incomplete': '请补齐服务地址、Client ID 和回调地址。',
    'Auth connection is disabled or archived': '登录方式已暂停。启用后可检查或发布。',
    'Auth integration is disabled or unavailable': '认证来源已暂停。请先启用来源。',
  };
  return messages[code] || '当前无法使用，请检查连接配置和供应商状态。';
};

export const methodLabel = (connection) => connection.displayName || ({ google: 'Google', password: '用户名密码', federated: '供应商登录' }[connection.methodKind]) || '自定义登录';
export const providerLabel = (kind, catalog) => catalog.find(item => item.providerKind === kind)?.displayName || kind;

export function sourceList(integrations, connections, catalog) {
  return [
    ...integrations.map(row => ({ ...row, sourceType: 'integration', sourceKey: row.integrationKey, name: row.displayName || row.integrationKey,
      providerName: providerLabel(row.providerKind, catalog) })),
    ...connections.filter(row => !row.integrationId && !row.archivedAt && row.resourceKind !== 'test').map(row => {
      const candidates = catalog.filter(manifest => manifest.sourceKind !== 'integration' && manifest.driverKey === row.driverKey && Object.values(manifest.runtimeMethods || {}).some(method => method.methodKind === row.methodKind));
      const providerKind = candidates.length === 1 ? candidates[0].providerKind : null;
      return { ...row, sourceType: 'connection', sourceKey: row.connectionKey, providerKind, name: methodLabel(row), providerName: providerKind ? providerLabel(providerKind, catalog) : "自定义认证" };
    }),
  ];
}

export function sourceValues(source) {
  const config = source?.publicConfig || {};
  if (source?.providerKind === 'username-password') return {
    allowUsername: (config.loginIdentifiers || ['username']).includes('username'), allowEmail: false, allowPhone: false,
    registrationEnabled: config.registrationEnabled === true,
    minimumPasswordLength: config.password?.minimumLength || 8, maximumPasswordLength: config.password?.maximumLength || 128,
  };
  if (source?.providerKind === 'better-auth') return { ...config, serviceUrl: String(config.issuer || '').replace(/\/api\/auth\/?$/, '') };
  return { ...config, ...(source?.providerKind === 'supabase' ? { projectUrl: config.projectUrl || String(config.issuer || '').replace(/\/auth\/v1\/?$/, '') } : {}) };
}

export function sourceMethods(source, summary, directory) {
  if (source?.sourceType === 'integration') return directory?.methods || [];
  if (!source) return [];
  const connection = summary.connections.find(row => row.connectionKey === source.sourceKey);
  if (!connection) return [];
  return [{ methodKey: connection.connectionKey, connectionKey: connection.connectionKey, connectionId: connection.connectionId,
    displayName: methodLabel(connection), kind: connection.methodKind, supported: ['google', 'password', 'federated'].includes(connection.methodKind),
    upstreamState: 'not_applicable', localEnabled: connection.enabled, check: connection.check || { signIn: 'pending' },
    realms: summary.bindings.filter(binding => String(binding.connectionId) === String(connection.connectionId)) }];
}
