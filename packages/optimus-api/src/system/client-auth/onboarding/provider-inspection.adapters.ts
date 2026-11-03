import { supabasePhoneForm } from "../providers/supabase-phone-otp.provider";
import { OnboardingAdapter, ProviderInspection, ProviderInspectionContext, ProviderInspectedMethod, ProviderMethodDescriptor, ProviderRuntimeCheck, toNativeCredentialRequestDescriptor } from '@mosaic-base/auth-provider-contract';
import { oidcPublicConfig } from '../providers/generic-oidc.provider';
import { assertGoogleMethodConfig } from '../providers/google-preset';
import { supabaseGoogleConfig } from '../providers/supabase-google.provider';
import { providerValue } from '../providers/supabase-social.provider';
import { assertSupabasePublicKey } from '../providers/supabase-public-key';
import { availableLocalPasswordPolicy, readLocalPasswordPolicy } from '../providers/local-password.provider';
import { normalizeIssuer } from '../providers/jwt-verifier';
import { STANDARD_AUTH_METHOD_ICONS } from '@mosaic-base/auth-provider-contract';
import { readSupabaseRuntimeSettings } from './supabase-runtime-settings.probe';
import { assertAuthFormSchema } from '@mosaic-base/auth-provider-contract';
import { supabasePasswordForm } from '../providers/supabase-password.provider';

const labels = { google: 'Google', azure: 'Microsoft', apple: 'Apple', github: 'GitHub', email: '邮箱', phone: '手机号', anonymous_users: '匿名登录' };
const safeEndpoint = (value: unknown) => {
    if (typeof value !== 'string') throw new Error('endpoint_invalid');
    const url = new URL(value);
    const local = process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local || url.username || url.password || url.hash) throw new Error('endpoint_invalid');
    return url;
};
async function readJson(url: string, signal?: AbortSignal) {
    safeEndpoint(url);
    const response = await fetch(url, { signal: signal || AbortSignal.timeout(5000), redirect: 'error' });
    if (!response.ok) throw new Error('endpoint_unavailable');
    return response.json();
}
function base(context: ProviderInspectionContext, complete: boolean, description: string, dashboardUrl?: string): ProviderInspection {
    const now = Date.now();
    return { providerKind: context.providerKind, scope: { key: context.integrationKey }, connectionStatus: 'unknown', configRevision: context.configRevision,
        observedAt: new Date(now).toISOString(), validUntil: new Date(now + 5 * 60_000).toISOString(), coverage: { complete, description }, methods: [], issues: [],
        actions: [{ key: 'edit-connection', kind: 'edit_connection', label: '编辑连接配置' }, { key: 'retry-check', kind: 'retry_check', label: '重新检查' },
            ...(dashboardUrl ? [{ key: 'provider-console', kind: 'open_dashboard' as const, label: '前往供应商后台', url: dashboardUrl }] : [])] };
}
const source = (context: ProviderInspectionContext) => ({ connectionId: context.integrationKey, connectionKey: context.integrationKey, driverKey: '', publicConfig: context.publicConfig, secrets: context.secrets });
const slugFor = (kind: string) => {
    const base = kind === 'azure' ? 'microsoft' : kind === 'anonymous' ? 'anonymous' : kind === 'password' ? 'username-password' : kind === 'federated' ? 'oidc' : kind.endsWith('_oidc') ? kind.slice(0, -5) : kind;
    return base.replace(/_/g, '-');
};
const identity = (kind: string, name: string, logo?: import('@mosaic-base/auth-provider-contract').AuthMethodLogo) => ({ slug: slugFor(kind), name, icon: STANDARD_AUTH_METHOD_ICONS[slugFor(kind) as keyof typeof STANDARD_AUTH_METHOD_ICONS] || 'custom', ...(logo ? { logo } : {}) });
const method = (methodKey: string, kind: string, name: string, configuration: ProviderInspectedMethod['configuration'], upstreamState: ProviderInspectedMethod['upstreamState'] = 'unknown'): ProviderInspectedMethod =>
    ({ methodKey, kind, ...identity(kind, name), configuration, upstreamState, listed: true, mode: 'redirect', capabilities: { signIn: true, signUp: false, recovery: false } });

export function withOidcInspection(adapter: OnboardingAdapter, dashboardUrl?: (context: ProviderInspectionContext) => string): OnboardingAdapter {
    const checkRuntime = (connection): ProviderRuntimeCheck => {
        try {
            const config = oidcPublicConfig(connection);
            safeEndpoint(config.issuer); const callback = safeEndpoint(config.redirectUri);
            if (callback.pathname !== '/api/auth/callback' || callback.search) throw new Error();
            if (adapter.manifest.runtimeSecretFields.some(field => field.required && !connection.secrets?.[field.key])) return { configuration: 'needs_setup', reasonCode: 'runtime_client_secret_missing', message: '请填写当前登录应用的运行凭据。' };
            if (connection.driverKey === 'generic-oidc' && config.connection === 'google-oauth2') assertGoogleMethodConfig(config);
            return { configuration: 'passed' };
        } catch { return { configuration: 'needs_setup', reasonCode: 'oidc_configuration_invalid', message: '请检查服务地址、运行应用与固定平台回调。' }; }
    };
    const describeMethod = (context: ProviderInspectionContext, key: string): ProviderMethodDescriptor | null => {
        if (key === 'hosted-login') return { driverKey: 'generic-oidc', methodKind: 'federated', mode: 'redirect', publicConfig: {} };
        if (key === 'google-oauth2' && context.publicConfig.connection === 'google-oauth2') return { driverKey: 'generic-oidc', methodKind: 'google', mode: 'redirect', publicConfig: { connection: 'google-oauth2' } };
        return null;
    };
    return { ...adapter, manifest: { ...adapter.manifest, contactProofSources: { email: ['google-id-token','auth0-google-social'] } }, checkRuntime, describeMethod, describePublicMethod(connection, info) {
        if (!info.kind || checkRuntime(connection).configuration !== 'passed') return null;
        if (info.kind === 'google') {
            try { assertGoogleMethodConfig(oidcPublicConfig(connection)); } catch { return null; }
        }
        const name = info.displayName || adapter.manifest.displayName || '供应商登录';
        return { kind: info.kind, ...identity(info.kind, name, info.logo), mode: 'redirect' };
    }, async inspect(context) {
        const result = base(context, false, '协议检查不包含供应商内部登录方式目录；请以适配器返回的能力描述为准。', dashboardUrl?.(context));
        const checked = checkRuntime({ ...source(context), driverKey: 'generic-oidc' });
        result.methods = [method('hosted-login', 'federated', adapter.manifest.displayName + ' 登录', checked.configuration)];
        if (context.publicConfig.connection === 'google-oauth2') result.methods.push(method('google-oauth2', 'google', 'Google（已指定 Connection）', checked.configuration));
        if (checked.configuration !== 'passed') {
            result.connectionStatus = 'needs_setup'; result.issues.push({ code: checked.reasonCode, message: checked.message }); return result;
        }
        try {
            const config = context.publicConfig;
            const data = await readJson(String(config.discoveryUrl || normalizeIssuer(String(config.issuer)) + '/.well-known/openid-configuration'), context.signal);
            if (typeof data?.issuer !== 'string' || normalizeIssuer(data.issuer) !== normalizeIssuer(String(config.issuer))) throw new Error();
            for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) safeEndpoint(data[key]);
            if (!Array.isArray(data.id_token_signing_alg_values_supported) || !data.id_token_signing_alg_values_supported.some(alg => ['RS256', 'ES256'].includes(alg))) throw new Error();
            const jwks = await readJson(data.jwks_uri, context.signal);
            if (!Array.isArray(jwks?.keys) || !jwks.keys.some(key => ['RSA', 'EC'].includes(key.kty) && !key.d && (key.use === undefined || key.use === 'sig'))) throw new Error();
            result.connectionStatus = 'ready';
            result.issues.push({ code: 'oidc_configuration_observed', message: '协议端点、应用配置和允许回调由适配器检查并返回。' });
        } catch {
            result.connectionStatus = 'unknown'; result.methods.forEach(item => item.configuration = 'unknown');
            result.issues.push({ code: 'oidc_probe_unavailable', message: '无法确认 OIDC 元数据或签名公钥，请检查供应商配置后重试。' });
        }
        return result;
    } };
}

export function withSupabaseInspection(adapter: OnboardingAdapter): OnboardingAdapter {
    const checkRuntime = (connection): ProviderRuntimeCheck => {
        try { supabaseGoogleConfig(connection.publicConfig); }
        catch { return { configuration: 'needs_setup', reasonCode: 'supabase_configuration_invalid', message: '请检查 Supabase 项目地址与平台回调。' }; }
        if (!connection.secrets?.clientKey) return { configuration: 'needs_setup', reasonCode: 'runtime_client_key_missing', message: '请填写当前项目的公共客户端 Key。' };
        try { assertSupabasePublicKey(connection.secrets.clientKey); }
        catch { return { configuration: 'needs_setup', reasonCode: 'runtime_client_key_invalid', message: '请使用 Publishable 或 anon 公共 Key。' }; }
        return { configuration: 'passed' };
    };
    const describeMethod = (_context: ProviderInspectionContext, key: string): ProviderMethodDescriptor | null => {
        if (key === 'google') return { driverKey: 'supabase-google', methodKind: 'google', mode: 'redirect', publicConfig: {} };
        if (key === 'email') return { driverKey: 'supabase-password', methodKind: 'password', mode: 'form', publicConfig: { credentialKind: 'email' } };
        if (key === 'phone') return { driverKey: 'supabase-phone-otp', methodKind: 'phone', mode: 'form', publicConfig: {} };
        if (key === 'anonymous_users') return null;
        try { providerValue(key); } catch { return null; }
        return { driverKey: 'supabase-social', methodKind: key === 'azure' ? 'microsoft' : key, mode: 'redirect', publicConfig: { provider: key } };
    };
    return { ...adapter, manifest: { ...adapter.manifest, contactProofSources: { email: ['supabase-google-social'], phone: ['supabase-phone-otp'] } }, checkRuntime, describePublicMethod(connection, info) {
        const runtime = info.methodKey ? describeMethod(connection.publicConfig as any, info.methodKey) : null;
        if (!runtime || runtime.driverKey !== connection.driverKey || checkRuntime(connection).configuration !== 'passed') return null;
        const kind = info.kind || runtime.methodKind; const name = info.displayName || '供应商登录';
        if (runtime.driverKey === 'supabase-phone-otp') return { kind, ...identity('phone', '手机号验证码', info.logo), mode: 'form', form: supabasePhoneForm(info.capabilities?.signUp === true) };
        if (runtime.driverKey === 'supabase-password') {
            const form = supabasePasswordForm(info.capabilities?.signUp === true ? ['signIn', 'signUp'] : ['signIn']);
            assertAuthFormSchema(form);
            return { kind, ...identity('email', '邮箱和密码', info.logo), mode: 'form', form };
        }
        return { kind, ...identity(kind, name, info.logo), mode: 'redirect' };
    }, validateRuntimeSecret(input) { assertSupabasePublicKey(input.clientKey); }, describeMethod, async inspect(context) {
        const projectRef = context.publicConfig.projectRef;
        const dashboard = typeof projectRef === 'string' && /^[a-z0-9]{20}$/.test(projectRef) ? `https://supabase.com/dashboard/project/${projectRef}/auth/providers` : undefined;
        const result = base(context, false, '公开认证开关；回调、上游应用凭据和具体邮箱流程需要另外验证。', dashboard);
        if (dashboard) result.actions.push({ key: 'redirect-console', kind: 'open_dashboard', label: '配置允许回调', url: `https://supabase.com/dashboard/project/${projectRef}/auth/url-configuration` });
        const checked = checkRuntime(source(context));
        if (checked.configuration !== 'passed') {
            result.connectionStatus = 'needs_setup'; result.issues.push({ code: checked.reasonCode, message: checked.message });
            return result;
        }
        try {
            const body = await readSupabaseRuntimeSettings(String(context.publicConfig.issuer), context.secrets.clientKey, context.signal);
            result.connectionStatus = 'ready'; result.coverage.complete = true;
            result.methods = Object.entries(body.external).filter(([key]) => /^[a-z][a-z0-9_-]{0,63}$/.test(key)).map(([key, value]) => ({
                ...method(key, key === 'azure' ? 'microsoft' : key === 'email' ? 'email' : key === 'anonymous_users' ? 'anonymous' : key, labels[key] || key, key === 'google' ? 'passed' : 'unknown', typeof value === 'boolean' ? value ? 'enabled' : 'disabled' : 'unknown'),
                // The inspection table is the provider capability catalog. It
                // includes every enabled upstream method; executable support is
                // reported separately by describeMethod()/methodDirectory().
                listed: value === true,
                mode: ['anonymous_users', 'email', 'phone'].includes(key) ? 'form' : 'redirect',
                capabilities: { signIn: true, signUp: ['google', 'email', 'phone'].includes(key) && body.disable_signup === false, recovery: false },
            }));
            result.issues.push({ code: 'supabase_capabilities_observed', message: '已读取 Supabase 公开能力开关；第三方应用配置继续由 Supabase 后台维护。' });
        } catch (error) {
            const reason = error instanceof Error && error.message === 'runtime_client_key_rejected' ? error.message : 'supabase_probe_unavailable';
            result.connectionStatus = reason === 'runtime_client_key_rejected' ? 'needs_setup' : 'unknown';
            result.issues.push({ code: reason, message: reason === 'runtime_client_key_rejected' ? '公共客户端 Key 被当前项目拒绝，请检查连接配置。' : '暂时无法读取公开认证设置，请稍后重试。' });
        }
        return result;
    } };
}

export function withFeishuInspection(adapter: OnboardingAdapter): OnboardingAdapter {
    const checkRuntime = (connection): ProviderRuntimeCheck => {
        const config = connection.publicConfig || {};
        if (typeof config.appId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(config.appId))
            return { configuration: 'needs_setup', reasonCode: 'feishu_configuration_invalid', message: '请检查飞书 App ID 与平台固定回调。' };
        try {
            const callback = safeEndpoint(String(config.redirectUri));
            if (callback.pathname !== '/api/auth/callback' || callback.search) throw new Error();
        } catch { return { configuration: 'needs_setup', reasonCode: 'feishu_configuration_invalid', message: '请检查飞书 App ID 与平台固定回调。' }; }
        if (!connection.secrets?.appSecret) return { configuration: 'needs_setup', reasonCode: 'runtime_app_secret_missing', message: '请填写飞书应用的 App Secret。' };
        return { configuration: 'passed' };
    };
    return { ...adapter, checkRuntime, describeMethod(_context, key) {
        return key === 'feishu' ? { driverKey: 'feishu-web', methodKind: 'feishu', mode: 'redirect', publicConfig: {} } : null;
    }, describePublicMethod(connection, info) {
        if (info.kind !== 'feishu' || connection.driverKey !== 'feishu-web' || checkRuntime(connection).configuration !== 'passed') return null;
        return { kind: 'feishu', slug: 'feishu', name: info.displayName || '飞书登录', icon: 'custom', mode: 'redirect' };
    }, async inspect(context) {
        const result = base(context, false, '本地配置完整性检查;真实凭据联调另行验收(design D6)。', 'https://open.feishu.cn/app');
        const checked = checkRuntime(source(context));
        result.methods = [method('feishu', 'feishu', '飞书登录', checked.configuration)];
        if (checked.configuration !== 'passed') {
            result.connectionStatus = 'needs_setup'; result.issues.push({ code: checked.reasonCode, message: checked.message }); return result;
        }
        result.connectionStatus = 'unknown';
        result.issues.push({ code: 'feishu_probe_deferred', message: '尚未调用飞书接口验证凭据;真实联调时确认。' });
        return result;
    } };
}

export function withLocalInspection(adapter: OnboardingAdapter): OnboardingAdapter {
    return { ...adapter, describePublicMethod(connection, info) {
        const policy = availableLocalPasswordPolicy(readLocalPasswordPolicy(connection));
        if (!policy || connection.driverKey !== 'local-password') return null;
        const kind = info.kind || 'password';
        const name = info.displayName || '用户名密码';
        return { kind, ...identity(kind, name, info.logo), mode: 'form',
            credentialRequest: toNativeCredentialRequestDescriptor(connection.connectionKey, policy) };
    }, normalizeSource(input) {
        const result = adapter.normalizeManual(input);
        if (!(result.publicConfig.loginIdentifiers as string[])?.includes('username')) throw new Error('请开放当前已支持的用户名登录');
        return result;
    }, checkRuntime(connection) {
        return availableLocalPasswordPolicy(readLocalPasswordPolicy(connection)) ? { configuration: 'passed' } : { configuration: 'needs_setup', reasonCode: 'local_policy_unavailable', message: '请开放已支持的登录标识。' };
    }, describeMethod(_context, key) {
        return key === 'password' ? { driverKey: 'local-password', methodKind: 'password', mode: 'form', publicConfig: {} } : null;
    }, async inspect(context) {
        const result = base(context, true, '平台本地凭据策略');
        const policy = readLocalPasswordPolicy(source(context));
        const available = availableLocalPasswordPolicy(policy);
        result.connectionStatus = available ? 'ready' : 'needs_setup';
        result.methods = [{ ...method('password', 'password', '用户名密码', available ? 'passed' : 'needs_setup', available ? 'enabled' : 'disabled'),
            mode: 'form', capabilities: { signIn: !!available, signUp: !!available && policy.registrationEnabled, recovery: !!available && policy.recoveryEnabled } }]; return result;
    } };
}
