import { SupabaseManagementAdapter } from "../supabase-management.adapter";

describe("SupabaseManagementAdapter", () => {
    const originalFetch = global.fetch;
    afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

    it("fails before redirecting when the OAuth App secret is missing", () => {
        const adapter = new SupabaseManagementAdapter({ get: (key: string) => key === "SUPABASE_OAUTH_CLIENT_ID" ? "client" : undefined } as any);
        expect(() => adapter.authorize({ state: "state", redirectUri: "https://platform.example/callback" })).toThrow("SUPABASE_OAUTH_CLIENT_SECRET is not configured");
    });

    it("exchanges and refreshes OAuth grants without exposing management credentials", async () => {
        const config = { get: jest.fn((key: string) => ({ SUPABASE_OAUTH_CLIENT_ID: "client", SUPABASE_OAUTH_CLIENT_SECRET: "secret" } as any)[key]) } as any;
        const adapter = new SupabaseManagementAdapter(config);
        global.fetch = jest.fn()
            .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "access", refresh_token: "refresh", expires_in: 3600, scope: "projects:read" }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600, scope: "projects:read" }) }) as any;
        const exchanged = await adapter.exchangeCallback({ code: "code", state: "state", redirectUri: "https://platform.example/callback", codeVerifier: "verifier" });
        expect(exchanged).toMatchObject({ accessToken: "access", refreshToken: "refresh" });
        const refreshed = await adapter.refresh!(exchanged);
        expect(refreshed).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-2" });
        expect(JSON.stringify(exchanged)).not.toContain("secret");
        expect((global.fetch as jest.Mock).mock.calls[1][1].body.toString()).toContain("grant_type=refresh_token");
    });

    it("lists only safe project summaries", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => ({ ok: true, json: async () => [{ ref: "project-ref", name: "Demo", organization_id: "org", database: { password: "secret" } }] })) as any;
        const resources = await adapter.listResources!({ accessToken: "access" });
        expect(resources).toEqual([{ key: "project-ref", displayName: "Demo", scope: { projectRef: "project-ref", organizationId: "org" }, metadata: {} }]);
        expect(JSON.stringify(resources)).not.toContain("secret");
    });

    it("imports only a publishable key and ignores secret keys", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => [
            { name: "service_role", api_key: "sb_secret_do_not_store" },
            { type: "publishable", api_key: "sb_publishable_runtime" },
        ] })) as any;
        await expect(adapter.getPublishableKey({ accessToken: "access" }, "project-ref")).resolves.toBe("sb_publishable_runtime");
    });

    it("does not let a legacy anon key hide a later publishable key", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => [
            { name: "anon", type: "legacy", api_key: "legacy-jwt" },
            { name: "server", type: "secret", api_key: "sb_secret_do_not_store" },
            { name: "browser", type: "publishable", api_key: "sb_publishable_runtime" },
        ] })) as any;
        await expect(adapter.getPublishableKey({ accessToken: "access" }, "project-ref")).resolves.toBe("sb_publishable_runtime");
    });

    it("reports scope denial separately from an absent Publishable Key", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => ({ ok: false, status: 403 })) as any;
        await expect(adapter.getPublishableKey({ accessToken: "access" }, "project-ref")).rejects.toMatchObject({ reasonCode: "scope_insufficient" });
    });

    it("returns missing when an authorized project only has legacy keys", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => [
            { type: "legacy", name: "anon", api_key: "legacy-anon-jwt" },
            { type: "legacy", name: "service_role", api_key: "legacy-service-jwt" },
        ] })) as any;
        await expect(adapter.getPublishableKey({ accessToken: "access" }, "project-ref")).resolves.toBeNull();
    });

    it("does not label invalid responses or expired grants as missing permissions", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => ({ ok: false, status: 401 })) as any;
        await expect(adapter.getPublishableKey({ accessToken: "access" }, "project-ref")).rejects.toMatchObject({ reasonCode: "reauthorization_required" });
        for (const body of [{ message: "wrong shape" }, [{ type: "publishable", prefix: "sb_publishable_" }]]) {
            global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body })) as any;
            await expect(adapter.getPublishableKey({ accessToken: "access" }, "project-ref")).rejects.toMatchObject({ reasonCode: "provider_management_unavailable" });
        }
    });
});
