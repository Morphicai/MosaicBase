import { OnboardingAdapterRegistry } from "@mosaic-base/auth-provider-contract";
import { auth0OnboardingAdapter, feishuOnboardingAdapter, googleOnboardingAdapter, supabaseOnboardingAdapter, usernamePasswordOnboardingAdapter } from "./provider-onboarding.adapters";
import { withFeishuInspection } from "./provider-inspection.adapters";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";

describe("Provider onboarding contract", () => {
    it("rejects contract-incomplete adapters at registration (spec: Adapter 注册契约)", () => {
        const registry = new ProviderOnboardingRegistry();
        const base: any = {
            manifest: { providerKind: "broken", driverKey: "generic-oidc", contractVersion: "1.0.0", capabilities: ["manual"], manualPublicFields: [], runtimeSecretFields: [], provisioningCredentialFields: [] },
            validateManual: () => ({ valid: true, errors: [] }),
            normalizeManual: () => ({ publicConfig: {} }),
        };
        // 缺 inspect/describeMethod/checkRuntime/describePublicMethod 任一项即注册期拒绝
        expect(() => registry.register({ ...base })).toThrow("inspection, public description and runtime checks");
        const partial: any = { ...base, inspect: async () => ({}), describeMethod: () => null };
        expect(() => registry.register(partial)).toThrow("inspection, public description and runtime checks");
    });

    it("registers Auth0 and Supabase catalog entries and validates provider-specific fields", () => {
        const registry = new OnboardingAdapterRegistry();
        registry.register(auth0OnboardingAdapter);
        registry.register(googleOnboardingAdapter);
        registry.register(supabaseOnboardingAdapter);
        registry.register(usernamePasswordOnboardingAdapter);
        expect(registry.list().map((item) => item.providerKind)).toEqual(["auth0", "google", "supabase", "username-password"]);

        const supabase = registry.get("supabase");
        expect(supabase.validateManual({
            issuer: "https://project.supabase.co/auth/v1",
            jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json",
            audience: "authenticated",
        }).valid).toBe(true);
        expect(supabase.validateManual({ issuer: "https://project.supabase.co/auth/v1", audience: "authenticated" }).valid).toBe(false);
        expect(supabase.normalizeManual({ issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/jwks", audience: "authenticated" }).runtimeSecret).toBeUndefined();
        expect(registry.get("username-password").validateManual({}).valid).toBe(true);
    });

    it("pins Google protocol fields and keeps its Secret outside the public preview", () => {
        const input = { clientId: "web.apps.googleusercontent.com", redirectUri: "https://api.example.com/api/auth/callback", clientSecret: "private" };
        expect(googleOnboardingAdapter.validateManual(input).valid).toBe(true);
        expect(googleOnboardingAdapter.normalizeManual(input)).toEqual({
            publicConfig: { issuer: "https://accounts.google.com", discoveryUrl: "https://accounts.google.com/.well-known/openid-configuration", clientId: input.clientId, redirectUri: input.redirectUri, scope: "openid profile email" },
            runtimeSecret: { clientSecret: "private" },
        });
        expect(googleOnboardingAdapter.validateManual({ ...input, redirectUri: "https://api.example.com/evil" }).valid).toBe(false);
    });

    it("registers the Feishu catalog entry with a redirect method and the Secret outside public config", () => {
        expect(feishuOnboardingAdapter.manifest.runtimeMethods).toMatchObject({ feishu: { driverKey: "feishu-web", methodKind: "feishu", mode: "redirect" } });
        expect(feishuOnboardingAdapter.manifest.sourcePublicFields?.map((field) => field.key)).toEqual(["appId", "redirectUri", "subject"]);

        const input = { appId: "cli_fixture_app", redirectUri: "https://api.example.com/api/auth/callback", appSecret: "fs-secret" };
        expect(feishuOnboardingAdapter.validateManual(input).valid).toBe(true);
        expect(feishuOnboardingAdapter.validateManual({ ...input, subject: "email" }).valid).toBe(false);
        expect(feishuOnboardingAdapter.normalizeManual(input)).toEqual({
            publicConfig: { appId: "cli_fixture_app", redirectUri: input.redirectUri, subject: "union_id" },
            runtimeSecret: { appSecret: "fs-secret" },
        });

        const adapter = withFeishuInspection(feishuOnboardingAdapter);
        const connection = { driverKey: "feishu-web", publicConfig: { appId: "cli_fixture_app", redirectUri: input.redirectUri, subject: "union_id" }, secrets: { appSecret: "fs-secret" } };
        expect(adapter.describePublicMethod(connection as any, { kind: "feishu" } as any)).toEqual({ kind: "feishu", slug: "feishu", name: "飞书登录", icon: "custom", mode: "redirect" });
        expect(adapter.checkRuntime({ ...connection, secrets: {} } as any)).toMatchObject({ configuration: "needs_setup", reasonCode: "runtime_app_secret_missing" });
        expect(adapter.describePublicMethod({ ...connection, publicConfig: { ...connection.publicConfig, redirectUri: "https://api.example.com/evil" } } as any, { kind: "feishu" } as any)).toBeNull();
    });

    it("rejects duplicate, unknown and secret-bearing public configuration paths", () => {
        const registry = new OnboardingAdapterRegistry(["supabase"]);
        expect(() => registry.register(auth0OnboardingAdapter)).toThrow("not allowlisted");
        registry.register(supabaseOnboardingAdapter);
        expect(() => registry.register(supabaseOnboardingAdapter)).toThrow("Duplicate");
        expect(() => registry.get("auth0")).toThrow("Unknown");

        const auth0 = new OnboardingAdapterRegistry();
        auth0.register(auth0OnboardingAdapter);
        expect(auth0.get("auth0").validateManual({
            issuer: "https://tenant.example.com/",
            clientId: "client",
            redirectUri: "https://app.example.com/callback",
            clientSecret: "server-only",
        }).valid).toBe(true);
    });

    it("carries no consumption policy on standard OIDC sources: policy keys are absent from fields and rejected by normalization", () => {
        const registry = new ProviderOnboardingRegistry();
        const oidc = registry.get("oidc");
        // P1/D2:来源层不承载消费策略——manifest 字段与 runtimePublicFields 均不含 loginDomains/ssoEnforced
        expect(oidc.manifest.sourcePublicFields?.map((field) => field.key)).toEqual(["issuer", "clientId", "redirectUri"]);
        expect(oidc.manifest.runtimePublicFields).not.toContain("loginDomains");
        expect(oidc.manifest.runtimePublicFields).not.toContain("ssoEnforced");
        const base = { issuer: "https://idp.example.com", clientId: "c", redirectUri: "https://app.example/api/auth/callback" };
        expect(oidc.normalizeManual({ ...base, clientSecret: "s" })).toEqual({
            publicConfig: { ...base, scope: "openid profile email" },
            runtimeSecret: { clientSecret: "s" },
        });
        // 拒收策略键:两条 normalize 路径一致拒绝
        expect(() => oidc.normalizeManual({ ...base, loginDomains: "corp.com" })).toThrow("消费策略");
        expect(() => oidc.normalizeSource!({ ...base, ssoEnforced: true })).toThrow("消费策略");
    });
});
