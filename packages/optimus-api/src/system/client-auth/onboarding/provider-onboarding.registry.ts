import { withBuiltinOnboardingLocales } from "./provider-onboarding.locales";
import { withOidcInspection, withSupabaseInspection, withLocalInspection, withFeishuInspection } from "./provider-inspection.adapters";
import { Injectable } from "@nestjs/common";
import { OnboardingAdapter, OnboardingAdapterManifest, ProviderExtensionRegistry, validateFields } from "@mosaic-base/auth-provider-contract";
import { auth0OnboardingAdapter, feishuOnboardingAdapter, supabaseOnboardingAdapter, usernamePasswordOnboardingAdapter } from "./provider-onboarding.adapters";
import { withBetterAuthManagement } from './better-auth.adapter';

/** OIDC 公开配置归一化:固定 scope;消费策略键(loginDomains/ssoEnforced)不入来源层。 */
function normalizeOidcPublicConfig(publicConfig: Record<string, unknown>): Record<string, unknown> {
    const { loginDomains, ssoEnforced, ...rest } = publicConfig;
    if (loginDomains !== undefined || ssoEnforced !== undefined) throw new Error("登录域名与强制 SSO 是登录方式的消费策略,认证来源不承载");
    return { ...rest, scope: "openid profile email" };
}

@Injectable()
export class ProviderOnboardingRegistry {
    private readonly registry: ProviderExtensionRegistry;

    constructor() {
        const configured = (process.env.AUTH_ONBOARDING_PROVIDER_ALLOWLIST || "")
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
        this.registry = new ProviderExtensionRegistry(configured);
        this.register(withBuiltinOnboardingLocales(withOidcInspection(auth0OnboardingAdapter, () => "https://manage.auth0.com/dashboard")));
        this.register(withBuiltinOnboardingLocales(withSupabaseInspection(supabaseOnboardingAdapter)));
        this.register(withBuiltinOnboardingLocales(withLocalInspection(usernamePasswordOnboardingAdapter)));
        this.register(withBuiltinOnboardingLocales(withFeishuInspection(feishuOnboardingAdapter)));
        const fields = [
            { key: "issuer", label: "Issuer", type: "url" as const, required: true },
            { key: "clientId", label: "Client ID", type: "string" as const, required: true },
            { key: "redirectUri", label: "平台 Callback", type: "url" as const, required: true },
        ];
        for (const providerKind of ["better-auth", "oidc"]) {
          const adapter: OnboardingAdapter = {
            manifest: { admin: { panelKey: "oidc-connect" }, runtimePublicFields: ["issuer", "clientId", "redirectUri", "scope", "jwksUrl", "discoveryUrl", "audience", "maxAge"], identityFields: ["issuer", "clientId"], providerKind, displayName: providerKind === "better-auth" ? "Better Auth" : "标准 OIDC", sourceKind: "integration", sourcePublicFields: providerKind === "better-auth" ? [
                { key: "serviceUrl", label: "Better Auth 服务地址", type: "url", required: true, placeholder: "http://127.0.0.1:8106", help: "填写已部署服务的 origin。平台会推导该服务的 OIDC 地址。" }, ...fields.filter(field => field.key !== "issuer")] : fields, runtimeMethods: { federated: { driverKey: "generic-oidc", methodKind: "federated", mode: "redirect" } }, driverKey: "generic-oidc", contractVersion: "1.0.0", capabilities: ["manual"],
                manualPublicFields: fields, runtimeSecretFields: [{ key: "clientSecret", label: "Client Secret", type: "secret", required: providerKind === "better-auth" }], provisioningCredentialFields: [] },
            normalizeSource: input => {
                const { clientSecret, serviceUrl, ...publicConfig } = input;
                if (providerKind === "better-auth") {
                    const address=new URL(String(serviceUrl));
                    if(address.pathname!=="/"||address.search||address.hash||address.username||address.password)throw new Error("服务地址只填写 origin，例如 http://127.0.0.1:8106");
                    publicConfig.issuer=address.origin+"/api/auth";
                }
                return { publicConfig: normalizeOidcPublicConfig(publicConfig),...(clientSecret?{runtimeSecret:{clientSecret:String(clientSecret)}}:{}) };
            },
            validateManual: input => validateFields(fields, input), normalizeManual: input => { const { clientSecret, ...publicConfig } = input; return { publicConfig: normalizeOidcPublicConfig(publicConfig), ...(clientSecret ? { runtimeSecret: { clientSecret: String(clientSecret) } } : {}) }; },
          };
          this.register(withBuiltinOnboardingLocales(providerKind === 'better-auth' ? withBetterAuthManagement(adapter) : withOidcInspection(adapter)));
        }
    }

    register(adapter: OnboardingAdapter): void {
        if (!adapter.inspect || !adapter.describeMethod || !adapter.checkRuntime || !adapter.describePublicMethod) throw new Error("Provider plugin must implement inspection, public description and runtime checks");
        this.registry.register({ manifest: adapter.manifest, config: adapter, conformance: {} });
    }

    list(): OnboardingAdapterManifest[] {
        const origin = process.env.AUTH_PUBLIC_ORIGIN || (process.env.NODE_ENV !== "production" ? `http://localhost:${process.env.APP_PORT || 8084}` : null);
        return this.registry.list().map(manifest => ({ ...manifest, sourcePublicFields: manifest.sourcePublicFields?.map(field => field.key === "redirectUri" && origin
            ? { ...field, defaultValue: new URL("/api/auth/callback", origin).toString(), readOnly: true } : field) }));
    }

    get(providerKind: string) {
        return this.registry.get(providerKind).config!;
    }
}
