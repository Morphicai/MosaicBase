import { OnboardingAdapter, ProviderInspectionContext, ProviderSettingsChange, assertSafeSettingsOutput, assertProviderInspection } from '@mosaic-base/auth-provider-contract';
import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { withOidcInspection } from './provider-inspection.adapters';

const methodKey = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(value);
export function betterAuthOrigin(issuer: unknown): string {
  const url = new URL(String(issuer));
  const local = process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local || url.pathname !== '/api/auth' || url.username || url.password || url.search || url.hash) throw new BadRequestException('Better Auth 服务地址无效');
  return url.origin;
}
async function supplierRequest(context: ProviderInspectionContext, management: boolean, change?: ProviderSettingsChange) {
  const origin = betterAuthOrigin(context.publicConfig.issuer);
  if (management && !context.secrets?.managementKey) throw new ForbiddenException('请配置 Better Auth 专用管理凭据');
  let response: Response;
  try {
    response = await fetch(origin + (management ? '/internal/auth/settings' : '/auth/methods'), {
      method: change ? 'POST' : 'GET', redirect: 'error', signal: context.signal || AbortSignal.timeout(5000),
      headers: { ...(management ? { Authorization: 'Bearer ' + context.secrets.managementKey } : {}), ...(change ? { 'content-type': 'application/json' } : {}) },
      ...(change ? { body: JSON.stringify(change) } : {}),
    });
  } catch { throw new ServiceUnavailableException('Better Auth 服务暂时无法连接'); }
  if (response.status === 401 || response.status === 403) throw new ForbiddenException('Better Auth 管理凭据被拒绝');
  if (response.status === 409) throw new ConflictException('供应商设置已变化，请刷新后重试');
  if (!response.ok) throw new BadRequestException('供应商配置未保存，请检查必填项和字段格式');
  const raw = await response.text();
  if (raw.length > 65536) throw new BadRequestException('供应商响应超出限制');
  const result = JSON.parse(raw); assertSafeSettingsOutput(result); return result;
}
export function withBetterAuthManagement(base: OnboardingAdapter): OnboardingAdapter {
  const oidc = withOidcInspection(base);
  return { ...oidc,
    normalizeSource(input) {
      const { managementKey, ...connectionValues } = input;
      const normalized = base.normalizeSource ? base.normalizeSource(connectionValues) : base.normalizeManual(connectionValues);
      return { ...normalized, publicConfig: { ...normalized.publicConfig, prompt: 'login' }, ...((normalized.runtimeSecret || managementKey) ? { runtimeSecret: { ...normalized.runtimeSecret, ...(managementKey ? { managementKey: String(managementKey) } : {}) } } : {}) };
    },
    manifest: { ...base.manifest, identityEvidenceCapability: { protocol: 'optimus-oidc-evidence/v1', sources: { email: 'better-auth-email', phone: 'better-auth-phone' } }, runtimePublicFields: [...(base.manifest.runtimePublicFields || []), 'prompt'], admin: { panelKey: 'better-auth-connect' }, settings: { panelKey: 'better-auth-settings', operations: [{ key: 'configure', label: '保存供应商配置', requiredScopes: [] }] },
      runtimeMethods: base.manifest.runtimeMethods, runtimeMethodFamilies: [{ driverKey: 'better-auth-oidc', mode: 'redirect' }],
      runtimeSecretFields: [...base.manifest.runtimeSecretFields, { key: 'managementKey', label: '专用管理 Key', type: 'secret', required: false, help: '与微服务的 BETTER_AUTH_MANAGEMENT_KEY 配对；用于管理其登录方式，不是 Google Secret' }] },
    readSettings: context => supplierRequest(context, true),
    updateSettings: (context, change) => {
      if (change.operationKey !== 'configure' || !methodKey(change.input?.key) || !change.input?.values || typeof change.input.values !== 'object') throw new BadRequestException('供应商配置输入无效');
      return supplierRequest(context, true, { operationKey: change.input.key, expectedRevision: change.expectedRevision, input: change.input.values as Record<string, unknown> });
    },
    describeMethod(context, key) {
      if (key === 'hosted-login') return oidc.describeMethod(context, key);
      return methodKey(key) ? { driverKey: 'better-auth-oidc', methodKind: key, mode: 'redirect', publicConfig: { authMethod: key } } : null;
    },
    checkRuntime(connection) {
      const result = oidc.checkRuntime(connection);
      if (connection.driverKey === 'better-auth-oidc' && !methodKey(connection.publicConfig.authMethod)) return { configuration: 'needs_setup', reasonCode: 'invalid_better_auth_method' };
      return result;
    },
    describePublicMethod(connection, info) {
      if (connection.driverKey !== 'better-auth-oidc') return oidc.describePublicMethod(connection, info);
      const key = connection.publicConfig.authMethod;
      if (!methodKey(key) || !info.slug || !info.icon || this.checkRuntime(connection).configuration !== 'passed') return null;
      return { kind: key, slug: info.slug, icon: info.icon, ...(info.logo ? { logo: info.logo } : {}), name: info.displayName, mode: 'redirect' };
    },
    async inspect(context) {
      const result = await oidc.inspect(context);
      if (result.connectionStatus !== 'ready') return result;
      try {
        const directory = await supplierRequest(context, false);
        if (directory.version !== 1 || directory.issuer !== context.publicConfig.issuer || !Array.isArray(directory.methods)) throw Error('Invalid method directory');
        result.coverage = { complete: true, description: 'Better Auth 当前运行实例的登录方式目录' };
        result.methods = [...result.methods, ...directory.methods.map(method => {
          if (!methodKey(method.methodKey) || method.methodKey === 'hosted-login' || method.mode !== 'redirect' || typeof method.revision !== 'string' || !method.revision || !method.capabilities?.signIn) throw Error('Invalid method');
          return { methodKey: method.methodKey, kind: method.methodKey, slug: method.slug, name: method.name, icon: method.icon, ...(method.logo ? { logo: method.logo } : {}), mode: 'redirect' as const,
            configuration: 'passed' as const, upstreamState: 'enabled' as const, listed: true, capabilities: method.capabilities };
        })];
        if (new Set(directory.methods.map(method => method.methodKey)).size !== directory.methods.length) throw Error('Duplicate method');
        if (!directory.methods.length) result.methods = [];
        assertProviderInspection(result);
      } catch {
        result.methods = [];
        result.connectionStatus = 'unknown'; result.coverage.complete = false;
        result.issues.push({ code: 'better_auth_methods_unavailable', message: '无法读取 Better Auth 当前登录方式，请检查微服务版本和配置' });
      }
      return result;
    },
  };
}
