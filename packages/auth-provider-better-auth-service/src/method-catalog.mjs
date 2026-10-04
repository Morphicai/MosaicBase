export const METHOD_CLAIM = 'https://optimus.local/auth/method';
export const REVISION_CLAIM = 'https://optimus.local/auth/method-revision';
export const METHOD_CATALOG = [
  { key: 'email', name: '邮箱密码', slug: 'email', icon: 'email', social: false },
  { key: 'google', name: 'Google', slug: 'google', icon: 'google', social: true },
  { key: 'github', name: 'GitHub', slug: 'github', icon: 'github', social: true },
  { key: 'microsoft', name: 'Microsoft', slug: 'microsoft', icon: 'microsoft', social: true },
];
export function initialSettings() {
  return { methods: Object.fromEntries(METHOD_CATALOG.map(method => [method.key, { enabled: method.key === 'email', revision: 1,
    ...(method.social ? { clientId: '', clientSecret: '', ...(method.key === 'microsoft' ? { tenantId: 'common' } : {}) } : { registrationEnabled: true }) }])) };
}
export function methodView(definition, config, baseURL) {
  return { methodKey: definition.key, name: definition.name, slug: definition.slug, icon: definition.icon, mode: 'redirect', enabled: config.enabled,
    ready: config.enabled && (!definition.social || !!config.clientId && !!config.clientSecret), revision: String(config.revision),
    ...(definition.social ? { clientId: config.clientId, clientSecretConfigured: !!config.clientSecret, callbackUrl: new URL('/api/auth/callback/' + definition.key, baseURL).toString(),
      ...(definition.key === 'microsoft' ? { tenantId: config.tenantId } : {}) } : { registrationEnabled: config.registrationEnabled }),
    fields: definition.social ? [{ key: 'clientId', label: 'Client ID', type: 'string', required: true },
      { key: 'clientSecret', label: 'Client Secret', type: 'secret', required: true },
      ...(definition.key === 'microsoft' ? [{ key: 'tenantId', label: 'Tenant ID', type: 'string', required: true, help: '使用 common 或指定租户 ID' }] : [])]
      : [{ key: 'registrationEnabled', label: '允许注册', type: 'boolean' }] };
}
export function applyMethodChange(settings, key, input) {
  const definition = METHOD_CATALOG.find(method => method.key === key);
  if (!definition || !input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid method configuration');
  const allowed = definition.social ? ['enabled', 'clientId', 'clientSecret', ...(key === 'microsoft' ? ['tenantId'] : [])] : ['enabled', 'registrationEnabled'];
  if (Object.keys(input).some(field => !allowed.includes(field)) || typeof input.enabled !== 'boolean') throw Error('Invalid method fields');
  const next = structuredClone(settings), method = next.methods[key];
  method.enabled = input.enabled;
  for (const field of allowed.filter(field => field !== 'enabled')) {
    if (input[field] === undefined || field === 'clientSecret' && input[field] === '') continue;
    if (field === 'registrationEnabled') { if (typeof input[field] !== 'boolean') throw Error('Invalid registration option'); }
    else if (typeof input[field] !== 'string' || input[field].length > 8192 || method.enabled && !input[field].trim()) throw Error('Invalid provider credential');
    method[field] = typeof input[field] === 'string' ? input[field].trim() : input[field];
  }
  if (method.enabled && definition.social && (!method.clientId || !method.clientSecret)) throw Error('启用前请填写 Client ID 和 Client Secret');
  if (method.enabled && key === 'microsoft' && !method.tenantId) throw Error('Microsoft 需要 Tenant ID');
  method.revision++;
  return next;
}
