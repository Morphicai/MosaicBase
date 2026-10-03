import { providerPanels } from './providers/panel-registry';

export const reasonText = (code) => {
  const messages = {
    upstream_method_disabled: '供应商已关闭此方式。请在供应商侧开启，再同步状态。',
    provider_inspection_stale: '此项目要求最新检查，请先重新检查供应商状态。',
    'Auth connection is disabled or archived': '登录方式已暂停。启用后可检查或发布。',
    'Auth integration is disabled or unavailable': '认证来源已暂停。请先启用来源。',
  };
  return messages[code] || '当前无法使用，请检查连接配置和供应商状态。';
};

export const methodLabel = (connection) => connection.displayName || ({ google: 'Google', password: '用户名密码', federated: '供应商登录' }[connection.methodKind]) || '自定义登录';
export const methodName = (method) => method?.name || method?.displayName || methodLabel(method) || '登录方式';
export const methodIcon = (method) => method?.icon || method?.slug || method?.kind || method?.methodKind || 'custom';
export const providerLabel = (kind, catalog) => catalog.find(item => item.providerKind === kind)?.displayName || kind;

export function sourceList(integrations, connections, catalog) {
  return [
    ...integrations.map(row => ({ ...row, sourceType: 'integration', sourceKey: row.integrationKey, name: row.displayName || row.integrationKey,
      providerName: providerLabel(row.providerKind, catalog) })),
    ...connections.filter(row => !row.integrationId && !row.archivedAt && row.resourceKind !== 'test').map(row => {
      const candidates = catalog.filter(manifest => manifest.sourceKind !== 'integration' && manifest.driverKey === row.driverKey && Object.values(manifest.runtimeMethods || {}).some(method => method.methodKind === row.methodKind));
      const providerKind = candidates.length === 1 ? candidates[0].providerKind : null;
      const method = candidates.length === 1 ? Object.values(candidates[0].runtimeMethods || {}).find(item => item.methodKind === row.methodKind) : null;
      return { ...row, sourceType: 'connection', sourceKey: row.connectionKey, providerKind, methodSupported: !!method, methodInteraction: method?.interaction, name: methodLabel(row), providerName: providerKind ? providerLabel(providerKind, catalog) : "自定义认证" };
    }),
  ];
}

export function sourceValues(source) {
  const config = source?.publicConfig || {};
  return providerPanels.connectionValues(source?.providerKind, config);
}

export function sourceMethods(source, summary, directory) {
  if (source?.sourceType === 'integration') return (directory?.methods || []).filter(method => method.listed === true);
  if (!source) return [];
  const connection = summary.connections.find(row => row.connectionKey === source.sourceKey);
  if (!connection) return [];
  return [{ methodKey: connection.connectionKey, connectionKey: connection.connectionKey, connectionId: connection.connectionId,
    name: methodName(connection), icon: methodIcon(connection), slug: connection.slug || connection.methodKind || 'custom', displayName: methodName(connection), kind: connection.methodKind, interaction: source.methodInteraction, supported: source.methodSupported === true && connection.driverDeployed === true,
    upstreamState: 'not_applicable', localEnabled: connection.enabled, check: connection.check || { configuration: 'passed' },
    realms: summary.bindings.filter(binding => String(binding.connectionId) === String(connection.connectionId)) }];
}
