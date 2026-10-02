import { MemoryCacheService } from "@optimus/cache-contract";
import { AuthStateStoreService } from "../../auth-state-store.service";
import { SupabaseManagementOAuthService } from "../supabase-management-oauth.service";
import { ProviderManagementError } from "@optimus/auth-provider-contract";

const browserNonce = Buffer.alloc(32, 1).toString("base64url");
const projectRef = "abcdefghijklmnopqrst";

describe("Supabase Management OAuth browser binding", () => {
    afterEach(() => jest.restoreAllMocks());

    function setup() {
        const state = new AuthStateStoreService(new MemoryCacheService());
        const managed = {
            discover: jest.fn(async (input: any) => ({ runId: "run-1", integration: { integrationKey: input.integrationKey } })),
            configureIntegration: jest.fn(async () => ({})),
        } as any;
        const config = { get: (key: string) => ({
            SUPABASE_OAUTH_REDIRECT_URI: "http://localhost:8084/api/auth/onboarding/oauth/supabase/callback", NODE_ENV: "development",
        } as Record<string, string>)[key] } as any;
        const adapter = {
            authorize: jest.fn((input: any) => ({ providerKind: "supabase",
                authorizationUrl: `https://api.supabase.com/v1/oauth/authorize?state=${input.state}&code_challenge=${input.codeChallenge}&code_challenge_method=S256`,
                expiresAt: new Date(Date.now() + 600_000).toISOString() })),
            exchangeCallback: jest.fn(async () => ({ accessToken: "access-secret", refreshToken: "refresh-secret",
                expiresAt: new Date(Date.now() + 3600_000).toISOString(), scopes: ["projects:read", "auth:read"] })),
            listResources: jest.fn(async () => [{ key: projectRef, displayName: "Demo", scope: { projectRef, organizationId: "org-1" }, metadata: {} }]),
            prepareRuntimeCredential: jest.fn(async () => ({ publishableKey: "sb_publishable_runtime" })),
        } as any;
        const admins = { findOne: jest.fn(async ({ where }: any) => ["admin-1", "admin-2"].includes(where.id) ? { id: where.id } : null) } as any;
        const source = { integrationId: "integration-1", integrationKey: "existing", providerKind: "supabase", displayName: "Existing source", publicConfig: { projectRef } };
        const integrations = { findOne: jest.fn(async ({ where }: any) => where.integrationKey === "existing" ? source : null) } as any;
        return { service: new SupabaseManagementOAuthService(config, state, managed, adapter, admins, integrations), state, managed, adapter, admins, config, integrations, source };
    }

    it("stores state before returning the PKCE URL and rejects cache failure", async () => {
        const { service, state } = setup();
        const flow = await service.begin("admin-1", browserNonce);
        const url = new URL(flow.authorizationUrl);
        expect(url.searchParams.get("state")).toBe(flow.flowId);
        expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(await state.getManagementFlow(flow.flowId)).toMatchObject({ actorId: "admin-1", stage: "authorize" });
        jest.spyOn(state, "putManagementFlow").mockResolvedValueOnce(false);
        await expect(service.begin("admin-1", browserNonce)).rejects.toThrow("Unable to store");
    });

    it("accepts the bound browser without Bearer, returns safe projects and refuses replay", async () => {
        const { service, adapter } = setup();
        const begun = await service.begin("admin-1", browserNonce);
        const result = await service.complete(browserNonce, begun.flowId, "authorization-code");
        expect(result.projects).toEqual([{ ref: projectRef, name: "Demo", organizationId: "org-1" }]);
        expect(JSON.stringify(result)).not.toMatch(/access-secret|refresh-secret|codeVerifier/);
        expect(adapter.exchangeCallback).toHaveBeenCalledWith(expect.objectContaining({ codeVerifier: expect.any(String) }));
        await expect(service.complete(browserNonce, begun.flowId, "authorization-code")).rejects.toThrow("missing or expired");
        expect(adapter.exchangeCallback).toHaveBeenCalledTimes(1);
    });

    it("rejects another browser without consuming the initiating browser's state", async () => {
        const { service, adapter } = setup();
        const begun = await service.begin("admin-1", browserNonce);
        await expect(service.complete(Buffer.alloc(32, 2).toString("base64url"), begun.flowId, "code")).rejects.toThrow("browser state");
        await expect(service.complete(undefined as any, begun.flowId, "code")).rejects.toThrow("browser binding");
        expect(adapter.exchangeCallback).not.toHaveBeenCalled();
        await expect(service.complete(browserNonce, begun.flowId, "code")).resolves.toHaveProperty("projects");
    });

    it("rejects expired flows and an administrator disabled after beginning OAuth", async () => {
        const { service, admins, adapter } = setup();
        const begun = await service.begin("admin-1", browserNonce);
        admins.findOne.mockResolvedValueOnce(null);
        await expect(service.complete(browserNonce, begun.flowId, "code")).rejects.toThrow("active super administrator");
        const now = Date.now();
        jest.spyOn(Date, "now").mockReturnValue(now + 601_000);
        await expect(service.complete(browserNonce, begun.flowId, "code")).rejects.toThrow("missing or expired");
        expect(adapter.exchangeCallback).not.toHaveBeenCalled();
    });

    it("pins project config and saves the refresh token without publishing login methods", async () => {
        const { service, managed } = setup();
        const begun = await service.begin("admin-1", browserNonce);
        const selected = await service.complete(browserNonce, begun.flowId, "code");
        await expect(service.selectProject({ actorId: "admin-2", flowId: selected.flowId, projectRef, displayName: "Main" })).rejects.toThrow("actor does not match");
        await expect(service.selectProject({ actorId: "admin-1", flowId: selected.flowId, projectRef: "unauthorized", displayName: "Main" })).rejects.toThrow("authorized project list");
        const result = await service.selectProject({ actorId: "admin-1", flowId: selected.flowId, projectRef, displayName: "Main" });
        expect(managed.discover).toHaveBeenCalledWith(expect.objectContaining({ displayName: "Main",
            publicConfig: { projectRef, projectUrl: `https://${projectRef}.supabase.co`, issuer: `https://${projectRef}.supabase.co/auth/v1`,
                jwksUrl: `https://${projectRef}.supabase.co/auth/v1/.well-known/jwks.json`, audience: "authenticated", redirectUri: "http://localhost:8084/api/auth/callback" },
            provisioningPayload: expect.objectContaining({ accessToken: "access-secret", refreshToken: "refresh-secret" }), actorId: "admin-1" }));
        expect(result.runtimeCredential).toBe("publishable-key-imported");
        expect(managed.configureIntegration).toHaveBeenCalledWith(expect.any(String), { runtimeSecret: { publishableKey: "sb_publishable_runtime" } }, "admin-1");
        expect(JSON.stringify(result)).not.toMatch(/access-secret|refresh-secret|sb_publishable_runtime/);
        await expect(service.selectProject({ actorId: "admin-1", flowId: selected.flowId, projectRef, displayName: "Main" })).rejects.toThrow("missing or expired");
        expect(managed.discover).toHaveBeenCalledTimes(1);
    });

    it("returns the stored selection expiry instead of extending it on every poll", async () => {
        const { service } = setup();
        const begun = await service.begin("admin-1", browserNonce);
        const selection = await service.complete(browserNonce, begun.flowId, "code");
        await expect(service.listProjects("admin-2", selection.flowId)).rejects.toThrow("actor does not match");
        const later = Date.now() + 30_000;
        jest.spyOn(Date, "now").mockReturnValue(later);
        expect((await service.listProjects("admin-1", selection.flowId)).expiresAt).toBe(selection.expiresAt);
    });

    it("retains successful discovery when creating a missing Publishable Key needs Secrets Write", async () => {
        const { service, managed, adapter } = setup();
        adapter.prepareRuntimeCredential.mockRejectedValueOnce(new ProviderManagementError("scope_insufficient", "secrets:write"));
        const begun = await service.begin("admin-1", browserNonce);
        const selection = await service.complete(browserNonce, begun.flowId, "code");
        const result = await service.selectProject({ actorId: "admin-1", flowId: selection.flowId, projectRef, displayName: "Main" });
        expect(result).toMatchObject({ runId: "run-1", runtimeCredential: "publishable-key-required" });
        expect(result.runtimeCredentialReason).toBe("scope_insufficient");
        expect(result.runtimeCredentialRequiredScope).toBe("secrets:write");
        expect(managed.discover).toHaveBeenCalledTimes(1);
        expect(managed.configureIntegration).not.toHaveBeenCalled();
    });

    it("returns the actual key-import failure without losing a successful discovery", async () => {
        const { service, managed, adapter } = setup();
        adapter.prepareRuntimeCredential.mockRejectedValueOnce(new ProviderManagementError("scope_insufficient", "secrets:read"));
        const begun = await service.begin("admin-1", browserNonce);
        const selection = await service.complete(browserNonce, begun.flowId, "code");
        const result = await service.selectProject({ actorId: "admin-1", flowId: selection.flowId, projectRef, displayName: "Main" });
        expect(result).toMatchObject({ runtimeCredential: "publishable-key-required", runtimeCredentialReason: "scope_insufficient" });
        expect(managed.discover).toHaveBeenCalledTimes(1);
        expect(managed.configureIntegration).not.toHaveBeenCalled();
    });

    it("keeps an existing runtime credential when automatic import is unavailable", async () => {
        const { service, managed, adapter } = setup();
        adapter.prepareRuntimeCredential.mockRejectedValueOnce(new ProviderManagementError("scope_insufficient", "secrets:write"));
        managed.discover.mockResolvedValueOnce({ integration: { integrationKey: "existing", credentialRef: "runtime-ref" } });
        const begun = await service.begin("admin-1", browserNonce, "existing");
        const selection = await service.complete(browserNonce, begun.flowId, "code");
        const result = await service.selectProject({ actorId: "admin-1", flowId: selection.flowId, projectRef, displayName: "Main" });
        expect(result.runtimeCredential).toBe("configured");
        expect(result).not.toHaveProperty("runtimeCredentialReason");
        expect(adapter.prepareRuntimeCredential).not.toHaveBeenCalled();
        expect(managed.configureIntegration).not.toHaveBeenCalled();
    });

    it("reauthorizes the original source and only offers its fixed project", async () => {
        const { service, managed, adapter } = setup();
        adapter.listResources.mockResolvedValueOnce([
            { key: "anotherprojectabcdefg", displayName: "Other", scope: {}, metadata: {} },
            { key: projectRef, displayName: "Demo", scope: {}, metadata: {} },
        ]);
        const begun = await service.begin("admin-1", browserNonce, "existing");
        const selection = await service.complete(browserNonce, begun.flowId, "new-app-code");
        expect(selection.projects.map(project => project.ref)).toEqual([projectRef]);
        const listing = await service.listProjects("admin-1", selection.flowId);
        expect(listing.reconnectTarget).toMatchObject({ integrationKey: "existing", displayName: "Existing source", projectRef });
        await expect(service.selectProject({ actorId: "admin-1", flowId: selection.flowId, projectRef: "anotherprojectabcdefg", displayName: "Existing source" })).rejects.toThrow();
        await service.selectProject({ actorId: "admin-1", flowId: selection.flowId, projectRef, displayName: "Existing source" });
        expect(managed.discover).toHaveBeenCalledWith(expect.objectContaining({ integrationKey: "existing", requireExistingIntegrationId: "integration-1" }));
        expect(managed.discover.mock.calls[0][0]).not.toHaveProperty("publicConfig");
    });

    it("does not exchange or save a grant for a missing, changed or unauthorized reconnect target", async () => {
        const { service, source, adapter, managed } = setup();
        await expect(service.begin("admin-1", browserNonce, "missing")).rejects.toThrow();
        const changed = await service.begin("admin-1", browserNonce, "existing");
        source.integrationId = "replacement";
        await expect(service.complete(browserNonce, changed.flowId, "code")).rejects.toThrow();
        expect(adapter.exchangeCallback).not.toHaveBeenCalled();
        source.integrationId = "integration-1";
        const begun = await service.begin("admin-1", browserNonce, "existing");
        adapter.listResources.mockResolvedValueOnce([{ key: "anotherprojectabcdefg", displayName: "Other", scope: {}, metadata: {} }]);
        await expect(service.complete(browserNonce, begun.flowId, "code")).rejects.toThrow("not authorized");
        expect(managed.discover).not.toHaveBeenCalled();
    });

    it("does not recreate a source deleted during project selection", async () => {
        const { service, integrations, managed } = setup();
        const begun = await service.begin("admin-1", browserNonce, "existing");
        const selection = await service.complete(browserNonce, begun.flowId, "code");
        integrations.findOne.mockResolvedValueOnce(null);
        await expect(service.selectProject({ actorId: "admin-1", flowId: selection.flowId, projectRef, displayName: "Existing source" })).rejects.toThrow();
        expect(managed.discover).not.toHaveBeenCalled();
    });
});
