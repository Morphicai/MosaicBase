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

    const context = { providerKind: "supabase", integrationKey: "fixture", publicConfig: { projectRef: "abcdefghijklmnopqrst" }, providerScope: { projectRef: "abcdefghijklmnopqrst" } };
    const response = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

    it("reuses an existing publishable key with read-only permission, without creating a key", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => response([{ type: "publishable", api_key: "sb_publishable_existing" }])) as any;
        await expect(adapter.prepareRuntimeCredential({ accessToken: "access", scopes: ["secrets:read"] }, context)).resolves.toEqual({ publishableKey: "sb_publishable_existing" });
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect((global.fetch as jest.Mock).mock.calls[0][1].method || "GET").toBe("GET");
    });

    it("creates only a publishable key when legacy keys are all that exist, and reuses it next time", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        const keys = [{ type: "legacy", name: "anon", api_key: "legacy-anon" }, { type: "legacy", name: "service_role", api_key: "legacy-service" }];
        global.fetch = jest.fn(async (_url, init: any) => {
            if (init.method === "POST") {
                const created = { type: "publishable", name: "Optimus Auth", api_key: "sb_publishable_created" };
                keys.push(created); return response(created, 201);
            }
            return response(keys);
        }) as any;
        const token = { accessToken: "access" };
        await expect(adapter.prepareRuntimeCredential(token, context)).resolves.toEqual({ publishableKey: "sb_publishable_created" });
        await expect(adapter.prepareRuntimeCredential(token, context)).resolves.toEqual({ publishableKey: "sb_publishable_created" });
        const posts = (global.fetch as jest.Mock).mock.calls.filter(([, init]) => init.method === "POST");
        expect(posts).toHaveLength(1);
        expect(posts[0][0]).toBe("https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/api-keys?reveal=true");
        expect(JSON.parse(posts[0][1].body)).toEqual({ type: "publishable", name: "Optimus Auth", description: "Public authentication client for Optimus" });
    });

    it("reports conditional Secrets Write permission without creating or misreporting Secrets Read", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async () => response([])) as any;
        await expect(adapter.prepareRuntimeCredential({ accessToken: "access", scopes: ["secrets:read"] }, context)).rejects.toMatchObject({ reasonCode: "scope_insufficient", requiredScope: "secrets:write" });
        expect(global.fetch).toHaveBeenCalledTimes(1);
        global.fetch = jest.fn().mockResolvedValueOnce(response([])).mockResolvedValueOnce(response(null, 403)) as any;
        await expect(adapter.prepareRuntimeCredential({ accessToken: "access" }, context)).rejects.toMatchObject({ reasonCode: "scope_insufficient", requiredScope: "secrets:write" });
        expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it("deduplicates concurrent preparation for the same grant but never shares another grant's permissions", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn(async (_url, init: any) => init.method === "POST" ? response({ type: "publishable", api_key: "sb_publishable_created" }, 201) : response([])) as any;
        const token = { accessToken: "access" };
        const results = await Promise.all([adapter.prepareRuntimeCredential(token, context), adapter.prepareRuntimeCredential(token, context),
            adapter.prepareRuntimeCredential({ accessToken: "read-only", scopes: ["secrets:read"] }, context).catch(error => error)]);
        expect(results.slice(0, 2)).toEqual([{ publishableKey: "sb_publishable_created" }, { publishableKey: "sb_publishable_created" }]);
        expect(results[2]).toMatchObject({ reasonCode: "scope_insufficient", requiredScope: "secrets:write" });
        expect((global.fetch as jest.Mock).mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
    });

    it("recovers an unrevealed successful creation by reading keys, without another create", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn().mockResolvedValueOnce(response([])).mockResolvedValueOnce(response({ type: "publishable", id: "new-id" }, 201))
            .mockResolvedValueOnce(response([{ type: "publishable", api_key: "sb_publishable_created" }])) as any;
        await expect(adapter.prepareRuntimeCredential({ accessToken: "access" }, context)).resolves.toEqual({ publishableKey: "sb_publishable_created" });
        expect((global.fetch as jest.Mock).mock.calls.map(([, init]) => init.method || "GET")).toEqual(["GET", "POST", "GET"]);
    });

    it("does not blindly retry a lost creation response; the next request reads and reuses the created key", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn().mockResolvedValueOnce(response([])).mockRejectedValueOnce(new Error("raw-provider-secret"))
            .mockResolvedValueOnce(response([{ type: "publishable", api_key: "sb_publishable_created" }])) as any;
        await expect(adapter.prepareRuntimeCredential({ accessToken: "access" }, context)).rejects.toMatchObject({ reasonCode: "provider_management_unavailable", message: "provider_management_unavailable" });
        await expect(adapter.prepareRuntimeCredential({ accessToken: "access" }, context)).resolves.toEqual({ publishableKey: "sb_publishable_created" });
        expect((global.fetch as jest.Mock).mock.calls.map(([, init]) => init.method || "GET")).toEqual(["GET", "POST", "GET"]);
    });

    it("refuses cross-project preparation and never stores a secret key from a malformed creation response", async () => {
        const adapter = new SupabaseManagementAdapter({ get: () => undefined } as any);
        global.fetch = jest.fn().mockResolvedValueOnce(response([])).mockResolvedValueOnce(response({ type: "secret", api_key: "sb_secret_do_not_store" }, 201))
            .mockResolvedValueOnce(response([{ type: "secret", api_key: "sb_secret_do_not_store" }])) as any;
        expect(() => adapter.prepareRuntimeCredential({ accessToken: "access" }, { ...context, providerScope: { projectRef: "other" } })).toThrow("范围不匹配");
        expect(global.fetch).not.toHaveBeenCalled();
        await expect(adapter.prepareRuntimeCredential({ accessToken: "access" }, context)).rejects.toMatchObject({ reasonCode: "provider_management_unavailable" });
    });
});
