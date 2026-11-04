import { assertSupabasePublicKey } from '../providers/supabase-public-key';
import {
    OnboardingAdapter,
    OnboardingNormalizedConfig,
    OnboardingValidationResult,
    DEFAULT_LOCAL_PASSWORD_POLICY,
    parseLocalPasswordPolicy,
    validateFields,
} from "@mosaic-base/auth-provider-contract";
import { googlePublicConfig } from "../providers/google-preset";

const googlePublicFields = [
    { key: "clientId", label: "Google OAuth Client ID", type: "string" as const, required: true, public: true },
    { key: "redirectUri", label: "平台固定 Callback URL", type: "url" as const, required: true, public: true, placeholder: "https://your-api.example/api/auth/callback" },
];

export const googleOnboardingAdapter: OnboardingAdapter = {
    normalizeSource: input => ({ publicConfig: googlePublicConfig(input), ...(input.clientSecret ? { runtimeSecret: { clientSecret: String(input.clientSecret) } } : {}) }),
    manifest: {
        providerKind: "google",
        displayName: "Google 直连", sourceKind: "direct", sourcePublicFields: googlePublicFields,
        runtimeMethods: { google: { driverKey: "generic-oidc", methodKind: "google", mode: "redirect" } },
        driverKey: "generic-oidc",
        contractVersion: "1.0.0",
        capabilities: ["manual"],
        manualPublicFields: googlePublicFields,
        runtimeSecretFields: [{ key: "clientSecret", label: "Google OAuth Client Secret", type: "secret", required: true }],
        provisioningCredentialFields: [],
    },
    validateManual(input): OnboardingValidationResult {
        const result = validateFields([...googlePublicFields, { key: "clientSecret", label: "Google OAuth Client Secret", type: "secret" as const, required: true }], input);
        if (!result.valid) return result;
        try { googlePublicConfig(input); return result; }
        catch (error) { return { valid: false, errors: [{ field: "redirectUri", message: error instanceof Error ? error.message : "Google callback 无效" }] }; }
    },
    normalizeManual(input): OnboardingNormalizedConfig {
        return { publicConfig: googlePublicConfig(input), runtimeSecret: { clientSecret: String(input.clientSecret) } };
    },
};

const auth0PublicFields = [
    { key: "issuer", label: "Auth0 Issuer", type: "url" as const, required: true, public: true, placeholder: "https://tenant.us.auth0.com/", help: "填写完整 Tenant URL，必须包含 https://；不要只填域名。" },
    { key: "clientId", label: "登录 Application Client ID", type: "string" as const, required: true, public: true, placeholder: "来自 Regular Web Application", help: "Auth0 Dashboard → Applications → Regular Web Application。不要使用 Management API / Machine-to-Machine Application 的 Client ID。" },
    { key: "redirectUri", label: "Callback URL", type: "url" as const, required: true, public: true, placeholder: "http://localhost:8084/api/auth/callback", help: "本地固定填写此地址，并在 Auth0 的 Allowed Callback URLs 中添加完全相同的值。" },
    { key: "connection", label: "指定 Connection（可选）", type: "string" as const, public: true, placeholder: "morphix-e2e-db", help: "留空使用托管登录；填写 google-oauth2 可验证已配置的 Google 路径。其它名称仅作为托管入口限定。" },
    { key: "accessTokenAudience", label: "Access Token Audience（可选）", type: "url" as const, public: true, placeholder: "https://api.example.com", help: "只有浏览器需要向受保护 API 获取严格 audience 的 access token 时才填写。" },
];

const supabasePublicFields = [
    { key: "issuer", label: "Issuer", type: "url" as const, required: true, public: true },
    { key: "jwksUrl", label: "JWKS URL", type: "url" as const, required: true, public: true },
    { key: "audience", label: "Audience", type: "string" as const, required: true, public: true },
];

const localPasswordPublicFields = [
    { key: "allowUsername", label: "允许用户名登录", type: "boolean" as const, public: true, help: "用户名为平台登录标识，不会由第三方资料自动创建。" },
    { key: "allowEmail", label: "允许邮箱登录", type: "boolean" as const, public: true, help: "外部 Provider email 不会自动占用本地邮箱标识。" },
    { key: "allowPhone", label: "允许手机号登录", type: "boolean" as const, public: true, help: "手机号需经后续的显式验证能力绑定后才能启用。" },
    { key: "registrationEnabled", label: "开放注册", type: "boolean" as const, public: true },
    { key: "minimumPasswordLength", label: "最小密码长度", type: "number" as const, public: true, help: "平台安全下限为 8；只能提高，不能降低。" },
    { key: "maximumPasswordLength", label: "最大密码长度", type: "number" as const, public: true, help: "平台上限为 128。" },
];

export const auth0OnboardingAdapter: OnboardingAdapter = {
    manifest: {
        admin: { panelKey: "auth0-connect" },
        runtimePublicFields: ["issuer", "clientId", "redirectUri", "scope", "connection", "discoveryUrl", "jwksUrl", "accessTokenAudience", "maxAge"],
        identityFields: ["issuer", "clientId"],
        providerKind: "auth0",
        displayName: "Auth0", sourceKind: "integration", sourcePublicFields: auth0PublicFields.filter(field => field.key !== "accessTokenAudience"),
        managementIdentityFields: ["domain"],
        runtimeMethods: { google: { driverKey: "generic-oidc", methodKind: "google", mode: "redirect" },
            password: { driverKey: "generic-oidc", methodKind: "federated", mode: "redirect" },
            federated: { driverKey: "generic-oidc", methodKind: "federated", mode: "redirect" } },
        driverKey: "generic-oidc",
        contractVersion: "1.0.0",
        capabilities: ["manual", "verify"],
        minimumProvisioningScopes: ["read:clients", "read:connections"],
        manualPublicFields: auth0PublicFields,
        runtimeSecretFields: [{ key: "clientSecret", label: "登录 Application Client Secret", type: "secret", required: true, help: "与上方 Regular Web Application 的 Client ID 配对。不要填写 Management API / M2M Secret。" }],
        provisioningCredentialFields: [],
    },
    validateManual(input): OnboardingValidationResult {
        const publicResult = validateFields(auth0PublicFields, input);
        const secretResult = validateFields([{ key: "clientSecret", label: "Application Client Secret", type: "secret", required: true }], input);
        const errors = [...publicResult.errors, ...secretResult.errors].map((error) => error.field === "issuer"
            ? { ...error, message: "Auth0 Issuer 必须是完整 HTTPS URL，例如 https://tenant.us.auth0.com/" }
            : error);
        return { valid: errors.length === 0, errors };
    },
    normalizeManual(input): OnboardingNormalizedConfig {
        const { clientSecret, ...publicConfig } = input as Record<string, unknown>;
        return { publicConfig, ...(clientSecret ? { runtimeSecret: { clientSecret: String(clientSecret) } } : {}) };
    },
};

export const supabaseOnboardingAdapter: OnboardingAdapter = {
    normalizeSource(input) {
        if (input.clientKey) assertSupabasePublicKey(input.clientKey);
        const project = new URL(String(input.projectUrl));
        if (project.pathname !== "/" || project.search || project.hash || project.username || project.password) throw new Error("项目地址只填写 origin，例如 https://project.supabase.co");
        const projectUrl = project.origin;
        return { publicConfig: { projectUrl, issuer: projectUrl + "/auth/v1", jwksUrl: projectUrl + "/auth/v1/.well-known/jwks.json", audience: "authenticated", redirectUri: input.redirectUri,
            ...(project.hostname.endsWith(".supabase.co") ? { projectRef: project.hostname.split(".")[0] } : {}) },
            ...(input.clientKey ? { runtimeSecret: { clientKey: String(input.clientKey) } } : {}) };
    },
    manifest: {
        admin: { panelKey: "supabase-connect" },
        runtimePublicFields: ["projectUrl", "projectRef", "issuer", "jwksUrl", "audience", "redirectUri", "algorithms"],
        identityFields: ["issuer", "projectUrl", "projectRef"],
        providerKind: "supabase",
        displayName: "Supabase", sourceKind: "integration", sourcePublicFields: [
            { key: "projectUrl", label: "项目地址", type: "url", required: true, placeholder: "https://project.supabase.co" },
            { key: "redirectUri", label: "平台回调地址", type: "url", required: true, help: "固定平台回调；Supabase 重定向白名单需允许本次登录的 state 参数，规则见下方。" },
        ],
        managementIdentityFields: ["projectRef"],
        runtimeMethods: {
            google: { driverKey: "supabase-google", methodKind: "google", mode: "redirect" },
            apple: { driverKey: "supabase-social", methodKind: "apple", mode: "redirect" }, azure: { driverKey: "supabase-social", methodKind: "microsoft", mode: "redirect" },
            bitbucket: { driverKey: "supabase-social", methodKind: "bitbucket", mode: "redirect" }, discord: { driverKey: "supabase-social", methodKind: "discord", mode: "redirect" },
            facebook: { driverKey: "supabase-social", methodKind: "facebook", mode: "redirect" }, figma: { driverKey: "supabase-social", methodKind: "figma", mode: "redirect" },
            fly: { driverKey: "supabase-social", methodKind: "fly", mode: "redirect" }, github: { driverKey: "supabase-social", methodKind: "github", mode: "redirect" },
            gitlab: { driverKey: "supabase-social", methodKind: "gitlab", mode: "redirect" }, keycloak: { driverKey: "supabase-social", methodKind: "keycloak", mode: "redirect" },
            kakao: { driverKey: "supabase-social", methodKind: "kakao", mode: "redirect" }, linkedin: { driverKey: "supabase-social", methodKind: "linkedin", mode: "redirect" }, linkedin_oidc: { driverKey: "supabase-social", methodKind: "linkedin_oidc", mode: "redirect" },
            notion: { driverKey: "supabase-social", methodKind: "notion", mode: "redirect" }, snapchat: { driverKey: "supabase-social", methodKind: "snapchat", mode: "redirect" }, spotify: { driverKey: "supabase-social", methodKind: "spotify", mode: "redirect" },
            slack: { driverKey: "supabase-social", methodKind: "slack", mode: "redirect" }, slack_oidc: { driverKey: "supabase-social", methodKind: "slack_oidc", mode: "redirect" }, twitch: { driverKey: "supabase-social", methodKind: "twitch", mode: "redirect" },
            twitter: { driverKey: "supabase-social", methodKind: "twitter", mode: "redirect" }, workos: { driverKey: "supabase-social", methodKind: "workos", mode: "redirect" }, zoom: { driverKey: "supabase-social", methodKind: "zoom", mode: "redirect" },
            federated: { driverKey: "supabase-jwks", methodKind: "federated", mode: "form" },
            email: { driverKey: "supabase-password", methodKind: "password", mode: "form" },
            phone: { driverKey: "supabase-phone-otp", methodKind: "phone", mode: "form" },
        },
        driverKey: "supabase-jwks",
        contractVersion: "1.0.0",
        capabilities: ["manual", "verify"],
        minimumProvisioningScopes: ["projects:read", "secrets:read"],
        manualPublicFields: supabasePublicFields,
        runtimeSecretFields: [{ key: "clientKey", label: "Supabase 公共客户端 Key", type: "secret", required: true, help: "原项目已有的应用访问标识，用于公开设置读取和登录 Code 交换。使用 Publishable 或有效 anon Key，无需管理授权。" }],
        provisioningCredentialFields: [],
    },
    validateManual(input): OnboardingValidationResult {
        return validateFields(supabasePublicFields, input);
    },
    normalizeManual(input): OnboardingNormalizedConfig {
        return { publicConfig: { ...input } };
    },
};

/** Platform-owned login method: no provider secret or public protocol config. */
export const usernamePasswordOnboardingAdapter: OnboardingAdapter = {
    manifest: {
        providerKind: "username-password",
        admin: { panelKey: 'native-connect' },
        displayName: "平台内置认证", sourceKind: "local", runtimeMethods: { password: { driverKey: "local-password", methodKind: "password", mode: "form" } }, sourcePublicFields: localPasswordPublicFields.map(field => ({ ...field,
            ...(["allowEmail", "allowPhone"].includes(field.key) ? { disabled: true, defaultValue: false, help: "验证投递尚未接入，当前不能发布该标识的登录。" } : {}),
            ...(field.key === "allowUsername" ? { defaultValue: true } : {}),
            ...(field.key === "minimumPasswordLength" ? { defaultValue: 8 } : {}),
            ...(field.key === "maximumPasswordLength" ? { defaultValue: 128 } : {}),
        })),
        driverKey: "local-password",
        contractVersion: "1.0.0",
        capabilities: ["manual"],
        manualPublicFields: localPasswordPublicFields,
        runtimeSecretFields: [],
        provisioningCredentialFields: [],
    },
    validateManual(input): OnboardingValidationResult {
        try {
            parseLocalPasswordPolicy(localPasswordPolicyFromInput(input));
            return validateFields(localPasswordPublicFields, input);
        } catch (error) {
            return { valid: false, errors: [{ field: "policy", message: error instanceof Error ? error.message : "用户名密码 Policy 无效" }] };
        }
    },
    normalizeManual(input): OnboardingNormalizedConfig {
        return { publicConfig: { ...parseLocalPasswordPolicy(localPasswordPolicyFromInput(input)) } };
    },
};

const feishuPublicFields = [
    { key: "appId", label: "飞书 App ID", type: "string" as const, required: true, public: true, placeholder: "cli_xxxxxxxx", help: "飞书开放平台 → 企业自建应用 → 凭证与基础信息。邀请制开通等需要邮箱证明的能力要求应用先开通 contact:user.email:readonly 与 contact:user.base:readonly 权限;未开通时登录照常,但不产出邮箱证明。" },
    { key: "redirectUri", label: "平台固定 Callback URL", type: "url" as const, required: true, public: true, placeholder: "https://your-api.example/api/auth/callback", help: "须与飞书应用「安全设置 → 重定向 URL」白名单逐项一致;本地联调用 http://localhost:8084/api/auth/callback。" },
    { key: "subject", label: "身份字段", type: "select" as const, public: true, defaultValue: "union_id", options: [
        { value: "union_id", label: "union_id(应用组内稳定)" },
        { value: "open_id", label: "open_id(单应用维度)" },
    ], help: "默认 union_id;选择 open_id 时 issuer 按应用隔离,不同应用的账号不会合并。" },
];

/** Feishu web login source: OAuth2-style code flow on Feishu's own endpoints (design D4). */
export const feishuOnboardingAdapter: OnboardingAdapter = {
    manifest: {
        providerKind: "feishu",
        displayName: "飞书登录", sourceKind: "direct", sourcePublicFields: feishuPublicFields,
        runtimeMethods: { feishu: { driverKey: "feishu-web", methodKind: "feishu", mode: "redirect" } },
        driverKey: "feishu-web",
        contractVersion: "1.0.0",
        capabilities: ["manual"],
        manualPublicFields: feishuPublicFields,
        runtimeSecretFields: [{ key: "appSecret", label: "飞书 App Secret", type: "secret", required: true, help: "企业自建应用的 App Secret,仅写入运行凭据,读取接口不回显。" }],
        provisioningCredentialFields: [],
    },
    validateManual(input): OnboardingValidationResult {
        return validateFields([...feishuPublicFields, { key: "appSecret", label: "飞书 App Secret", type: "secret" as const, required: true }], input);
    },
    normalizeManual(input): OnboardingNormalizedConfig {
        const { appSecret, ...rest } = input as Record<string, unknown>;
        const subject = rest.subject === "open_id" ? "open_id" : "union_id";
        return { publicConfig: { ...rest, subject }, ...(appSecret ? { runtimeSecret: { appSecret: String(appSecret) } } : {}) };
    },
};

function localPasswordPolicyFromInput(input: Record<string, unknown>) {
    if (input.policy && typeof input.policy === "object") return input.policy;
    const hasPolicyFields = ["allowUsername", "allowEmail", "allowPhone", "registrationEnabled", "minimumPasswordLength", "maximumPasswordLength"]
        .some((key) => input[key] !== undefined);
    if (!hasPolicyFields) return DEFAULT_LOCAL_PASSWORD_POLICY;
    const fallback = DEFAULT_LOCAL_PASSWORD_POLICY;
    return {
        version: 1,
        loginIdentifiers: [
            input.allowUsername === true ? "username" : null,
            input.allowEmail === true ? "email" : null,
            input.allowPhone === true ? "phone" : null,
        ].filter((value): value is "username" | "email" | "phone" => !!value),
        registrationEnabled: input.registrationEnabled === undefined ? fallback.registrationEnabled : input.registrationEnabled,
        password: {
            minimumLength: input.minimumPasswordLength === undefined ? fallback.password.minimumLength : input.minimumPasswordLength,
            maximumLength: input.maximumPasswordLength === undefined ? fallback.password.maximumLength : input.maximumPasswordLength,
        },
        recoveryEnabled: false,
        requireVerifiedIdentifier: false,
    };
}
