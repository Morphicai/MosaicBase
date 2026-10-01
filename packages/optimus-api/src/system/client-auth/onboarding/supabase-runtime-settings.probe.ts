import { ProviderMethod, ProviderProbeAdapter, ProviderProbeInput, ProviderProbeResult } from "@optimus/auth-provider-contract";

/** Low-privilege Supabase capability probe; it never calls the Management API. */
export class SupabaseRuntimeSettingsProbe implements ProviderProbeAdapter {
    readonly providerKind = "supabase";

    async probe(input: ProviderProbeInput): Promise<ProviderProbeResult> {
        const now = new Date();
        const validUntil = new Date(now.getTime() + 5 * 60_000);
        const publishableKey = input.connection.secrets?.publishableKey;
        if (!publishableKey) return unknownResult(now, validUntil, input.connection.configFingerprint, "runtime_publishable_key_missing");
        const projectUrl = projectOrigin(input.connection.publicConfig);
        if (!projectUrl) return unknownResult(now, validUntil, input.connection.configFingerprint, "project_url_missing");

        let response: Response;
        try {
            response = await fetch(`${projectUrl}/auth/v1/settings`, {
                headers: { apikey: publishableKey },
                signal: input.context.signal || AbortSignal.timeout(5000),
                redirect: "error",
            });
        } catch {
            return unknownResult(now, validUntil, input.connection.configFingerprint, "runtime_settings_unavailable");
        }
        if (!response.ok) {
            return unknownResult(now, validUntil, input.connection.configFingerprint,
                response.status === 401 || response.status === 403 ? "runtime_publishable_key_rejected" : "runtime_settings_unavailable");
        }
        const body = await response.json().catch(() => null) as Record<string, unknown> | null;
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
            methodKey, kind, interaction, displayName: kind,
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
