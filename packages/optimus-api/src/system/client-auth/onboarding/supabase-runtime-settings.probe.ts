import { ProviderMethod, ProviderProbeAdapter, ProviderProbeInput, ProviderProbeResult, STANDARD_AUTH_METHOD_ICONS } from "@optimus/auth-provider-contract";
import { assertSupabasePublicKey } from '../providers/supabase-public-key';

/** Shared bounded public settings request; never calls the Management API. */
export async function readSupabaseRuntimeSettings(issuer: string, clientKey: string, signal?: AbortSignal): Promise<any> {
    assertSupabasePublicKey(clientKey);
    const url = new URL(issuer);
    const local = process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/auth/v1')) throw new Error('supabase_configuration_invalid');
    const response = await fetch(issuer + '/settings', { headers: { apikey: clientKey }, signal: signal || AbortSignal.timeout(5000), redirect: 'error' });
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'runtime_client_key_rejected' : 'supabase_probe_unavailable');
    const body = await response.json();
    if (!isRecord(body?.external)) throw new Error('supabase_probe_unavailable');
    return { external: Object.fromEntries(Object.entries(body.external).filter(([key]) => /^[a-z][a-z0-9_-]{0,63}$/.test(key))
        .map(([key, value]) => [key, typeof value === 'boolean' ? value : null])), disable_signup: typeof body.disable_signup === 'boolean' ? body.disable_signup : null };
}

/** Low-privilege Supabase capability probe; it never calls the Management API. */
export class SupabaseRuntimeSettingsProbe implements ProviderProbeAdapter {
    readonly providerKind = "supabase";

    async probe(input: ProviderProbeInput): Promise<ProviderProbeResult> {
        const now = new Date();
        const validUntil = new Date(now.getTime() + 5 * 60_000);
        const clientKey = input.connection.secrets?.clientKey;
        if (!clientKey) return unknownResult(now, validUntil, input.connection.configFingerprint, "runtime_client_key_missing");
        const projectUrl = projectOrigin(input.connection.publicConfig);
        if (!projectUrl) return unknownResult(now, validUntil, input.connection.configFingerprint, "project_url_missing");

        let body: Record<string, unknown>;
        try {
            body = await readSupabaseRuntimeSettings(projectUrl + '/auth/v1', clientKey, input.context.signal);
        } catch {
            return unknownResult(now, validUntil, input.connection.configFingerprint, "runtime_settings_unavailable");
        }
        const external = isRecord(body?.external) ? body.external : null;
        if (!external) return unknownResult(now, validUntil, input.connection.configFingerprint, "runtime_settings_invalid");
        const methods = methodDirectory(external);
        return {
            status: "ready",
            capabilities: { signIn: methods.some(method => method.upstreamState === "enabled"), signUp: false, recovery: false },
            checkedAt: now.toISOString(), validUntil: validUntil.toISOString(),
            configFingerprint: input.connection.configFingerprint, methods,
        };
    }
}

function projectOrigin(config: Record<string, unknown>): string | null {
    const value = typeof config.projectUrl === "string" ? config.projectUrl : typeof config.issuer === "string" ? String(config.issuer).replace(/\/auth\/v1\/?$/, "") : null;
    if (!value) return null;
    try {
        const parsed = new URL(value);
        if (!["https:", "http:"].includes(parsed.protocol) || parsed.pathname !== "/" || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
        return parsed.origin;
    } catch { return null; }
}

function methodDirectory(external: Record<string, unknown>): ProviderMethod[] {
    const methods: Array<[string, string, "redirect" | "credential-request" | "challenge"]> = [
        ["google", "google", "redirect"], ["azure", "microsoft", "redirect"], ["apple", "apple", "redirect"],
        ["github", "github", "redirect"], ["email", "password", "credential-request"], ["phone", "phone", "challenge"],
    ];
    return methods.map(([methodKey, kind, interaction]) => {
        const enabled = external[methodKey];
        return {
            methodKey, kind, slug: kind, name: kind, icon: STANDARD_AUTH_METHOD_ICONS[kind as keyof typeof STANDARD_AUTH_METHOD_ICONS] || 'custom', interaction,
            upstreamState: typeof enabled === "boolean" ? enabled ? "enabled" : "disabled" : "unknown",
            capabilities: { signIn: true, signUp: false, recovery: false },
        } as ProviderMethod;
    });
}

function unknownResult(now: Date, validUntil: Date, configFingerprint: string | undefined, reasonCode: string): ProviderProbeResult {
    return { status: "unknown", capabilities: { signIn: false, signUp: false, recovery: false },
        checkedAt: now.toISOString(), validUntil: validUntil.toISOString(), configFingerprint, reasonCode };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}
