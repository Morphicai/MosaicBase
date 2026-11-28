import { BadRequestException } from "@nestjs/common";
import { ManagementContext, ProviderSettingsChange, ProviderSettingsPreview, ProviderSettingsSnapshot } from "@mosaic-base/auth-provider-contract";

export const SUPABASE_SETTINGS = { panelKey: "supabase-auth", operations: [
    { key: "runtime.prepare", label: "自动准备运行凭据", requiredScopes: ["secrets:read"] },
    { key: "google.configure", label: "配置 Google", requiredScopes: ["auth:write"] },
    { key: "redirects.ensure-platform-callback", label: "补齐平台回调", requiredScopes: ["auth:write"] },
] };

export function settingsProject(context: ManagementContext): string {
    const project = context.publicConfig.projectRef;
    if (typeof project !== "string" || !/^[a-z0-9]{20}$/.test(project) || context.providerScope?.projectRef && context.providerScope.projectRef !== project) throw new BadRequestException("Supabase 项目范围不匹配");
    return project;
}

export function supabaseSettingsPatch(context: ManagementContext, current: ProviderSettingsSnapshot, change: ProviderSettingsChange): { patch: Record<string, unknown>; preview: ProviderSettingsPreview } {
    settingsProject(context);
    const input = change.input;
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new BadRequestException("设置输入必须为对象");
    const patch: Record<string, unknown> = {};
    const changes: ProviderSettingsPreview["changes"] = [];
    if (change.operationKey === "runtime.prepare") {
        if (Object.keys(input).length) throw new BadRequestException("运行凭据由供应商自动准备，不能传入自定义 Key 或项目");
        if (!current.values.runtimeCredentialConfigured) changes.push({ field: "runtimeCredentialConfigured", before: false, after: true });
    } else if (change.operationKey === "google.configure") {
        if (Object.keys(input).some(key => !["enabled", "clientId", "secret"].includes(key))) throw new BadRequestException("未知的 Google 配置字段");
        if (input.enabled !== undefined) {
            if (typeof input.enabled !== "boolean") throw new BadRequestException("Google 开关必须为布尔值");
            if (input.enabled !== current.values.googleEnabled) { patch.external_google_enabled = input.enabled; changes.push({ field: "googleEnabled", before: current.values.googleEnabled, after: input.enabled }); }
        }
        if (input.clientId !== undefined) {
            if (typeof input.clientId !== "string" || input.clientId.length > 2000 || !input.clientId.split(",").every(id => /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id.trim()))) throw new BadRequestException("请填写有效的 Google Client ID");
            const value = input.clientId.split(",").map(id => id.trim()).join(",");
            if (value !== current.values.googleClientId) { patch.external_google_client_id = value; changes.push({ field: "googleClientId", before: current.values.googleClientId, after: value }); }
        }
        if (input.secret !== undefined && (typeof input.secret !== "string" || input.secret.length > 8192)) throw new BadRequestException("Google Secret 格式无效");
        if (typeof input.secret === "string" && input.secret) { patch.external_google_secret = input.secret; changes.push({ field: "googleSecretConfigured", before: current.values.googleSecretConfigured, after: "替换（不回显）" }); }
        const enabled = input.enabled ?? current.values.googleEnabled;
        if (enabled && (!(patch.external_google_client_id || current.values.googleClientId) || !(patch.external_google_secret || current.values.googleSecretConfigured))) throw new BadRequestException("开启 Google 前请补齐 Client ID 和 Secret");
    } else if (change.operationKey === "redirects.ensure-platform-callback") {
        if (Object.keys(input).length) throw new BadRequestException("平台回调由当前来源固定，不能传入其他地址");
        const callback = String(context.publicConfig.redirectUri || "");
        let url: URL;
        try { url = new URL(callback); } catch { throw new BadRequestException("平台业务回调未配置"); }
        const local = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
        if ((url.protocol !== "https:" && !local) || url.pathname !== "/api/auth/callback" || url.username || url.password || url.search || url.hash) throw new BadRequestException("平台业务回调无效");
        const before = current.values.redirects as string[];
        if (!Array.isArray(before)) throw new BadRequestException("供应商回调列表未知");
        if (!before.includes(callback)) { const after = [...before, callback]; patch.uri_allow_list = after.join(","); changes.push({ field: "redirects", before, after }); }
    } else throw new BadRequestException("此供应商未实现该设置操作");
    return { patch, preview: { changes, affectedMethods: change.operationKey === "google.configure" && changes.length ? ["google"] : [] } };
}
