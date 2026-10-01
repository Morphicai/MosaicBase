import { SupabaseManagementOAuthService } from "../supabase-management-oauth.service";

describe("SupabaseManagementOAuthService", () => {
    const originalFetch = global.fetch;
    afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

    function setup() {
        const state = {
            putManagementFlow: jest.fn(async () => true),
            consumeManagementFlow: jest.fn(),
        } as any;
        const managed = { discover: jest.fn(async (input: any) => ({ runId: "run-1", providerKind: input.providerKind })) } as any;
        const config = { get: jest.fn((key: string) => ({
            SUPABASE_OAUTH_CLIENT_ID: "oauth-client",
            SUPABASE_OAUTH_CLIENT_SECRET: "oauth-secret",
            SUPABASE_OAUTH_REDIRECT_URI: "https://platform.example/api/auth/onboarding/oauth/supabase/callback",
        } as Record<string, string>)[key]) } as any;
        const adapter = {
            authorize: jest.fn((input: any) => ({ providerKind: "supabase", authorizationUrl: `https://api.supabase.com/v1/oauth/authorize?response_type=code&client_id=oauth-client&state=${input.state}&code_challenge=${input.codeChallenge}&code_challenge_method=S256`, expiresAt: new Date(Date.now() + 600_000).toISOString() })),
            exchangeCallback: jest.fn(async () => ({ accessToken: "access-secret", refreshToken: "refresh-secret", expiresAt: new Date(Date.now() + 3600_000).toISOString(), scopes: ["projects:read"] })),
            listResources: jest.fn(async () => [{ key: "project-ref", displayName: "Demo", scope: { projectRef: "project-ref" }, metadata: { organizationId: "org-1" } }]),
        } as any;
        return { service: new SupabaseManagementOAuthService(config, state, managed, adapter), state, managed, adapter };
    }

    it("creates a short-lived PKCE authorization URL without exposing the client secret", () => {
        const { service, state } = setup();
        const result = service.begin("admin-1");
        const url = new URL(result.authorizationUrl);
        expect(url.origin).toBe("https://api.supabase.com");
        expect(url.pathname).toBe("/v1/oauth/authorize");
        expect(url.searchParams.get("client_id")).toBe("oauth-client");
        expect(url.searchParams.get("response_type")).toBe("code");
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");
        expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{40,}$/);
        expect(url.searchParams.get("state")).toBe(result.flowId);
        expect(result.authorizationUrl).not.toContain("oauth-secret");
        expect(state.putManagementFlow).toHaveBeenCalledWith(result.flowId, expect.objectContaining({ actorId: "admin-1", codeVerifier: expect.any(String) }), 600);
    });

    it("exchanges the callback server-side and returns only safe project summaries", async () => {
        const { service, state } = setup();
        state.consumeManagementFlow.mockResolvedValue({ actorId: "admin-1", providerKind: "supabase", redirectUri: "https://platform.example/api/auth/onboarding/oauth/supabase/callback", codeVerifier: "verifier", createdAt: new Date().toISOString() });
        const result = await service.complete("admin-1", "state-1", "authorization-code");
        expect(result.projects).toEqual([{ ref: "project-ref", name: "Demo", organizationId: "org-1" }]);
        expect(JSON.stringify(result)).not.toContain("access-secret");
        expect(JSON.stringify(result)).not.toContain("refresh-secret");
        expect(JSON.stringify(result)).not.toContain("must-not-leave");
        expect(state.putManagementFlow).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ actorId: "admin-1", credential: expect.objectContaining({ accessToken: "access-secret" }) }), 600);
    });

    it("uses the selected authorized project to create a managed discovery plan", async () => {
        const { service, state, managed } = setup();
        state.consumeManagementFlow.mockResolvedValue({ actorId: "admin-1", providerKind: "supabase", credential: { accessToken: "access" }, projects: [{ ref: "project-ref", name: "Demo" }], createdAt: new Date().toISOString() });
        await expect(service.selectProject({ actorId: "admin-1", flowId: "flow-1", projectRef: "project-ref", displayName: "Supabase Main" })).resolves.toEqual({ runId: "run-1", providerKind: "supabase" });
        expect(managed.discover).toHaveBeenCalledWith(expect.objectContaining({ providerKind: "supabase", provisioningPayload: { projectRef: "project-ref", accessToken: "access" }, actorId: "admin-1" }));
    });
});
