import { AuthOnboardingService } from "./auth-onboarding.service";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";

function repository() {
    const records: any[] = [];
    return {
        create: jest.fn((value) => value),
        save: jest.fn(async (value) => { const saved = { ...value, createdAt: value.createdAt || new Date() }; records.push(saved); return saved; }),
        findOne: jest.fn(async ({ where }: any) => records.find((record) => Object.entries(where).every(([key, value]) => record[key] === value)) || null),
    } as any;
}

describe("AuthOnboardingService", () => {
    let runs: ReturnType<typeof repository>;
    let plans: ReturnType<typeof repository>;
    let credentials: any;
    let control: any;
    let service: AuthOnboardingService;

    beforeEach(() => {
        runs = repository();
        plans = repository();
        credentials = { create: jest.fn(async () => ({ credentialRef: "authcred_runtime" })) };
        control = {
            createConnection: jest.fn(async (input) => ({ connectionId: "11", connectionKey: input.connectionKey, driverKey: input.driverKey })),
            bindConnection: jest.fn(async () => ({ realmConnectionId: "12" })),
        };
        service = new AuthOnboardingService(runs, plans, new ProviderOnboardingRegistry(), credentials, control, { createLog: jest.fn(async () => undefined) } as any);
    });

    it("creates a redacted Supabase manual plan without writing Connection or Secret", async () => {
        const result = await service.createManualPlan({
            providerKind: "supabase",
            connectionKey: "supabase-manual",
            values: { issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json", audience: "authenticated" },
            actorId: "admin",
        });
        expect(result.status).toBe("awaiting-confirmation");
        expect(result.plan.publicPreview).not.toHaveProperty("managementToken");
        expect(credentials.create).not.toHaveBeenCalled();
        expect(control.createConnection).not.toHaveBeenCalled();
    });

    it("plans Google with a redacted preview and applies it using only a Credential Store reference", async () => {
        const input = { clientId: "web.apps.googleusercontent.com", redirectUri: "https://api.example.com/api/auth/callback", clientSecret: "private-google-secret" };
        const planned = await service.createManualPlan({ providerKind: "google", connectionKey: "google-main", values: input });
        expect(JSON.stringify(planned)).not.toContain(input.clientSecret);
        const originalFetch = global.fetch;
        global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ issuer: "https://accounts.google.com" }) })) as any;
        try {
            await service.applyManual({ runId: planned.runId, planVersion: planned.plan.version, providerKind: "google", connectionKey: "google-main", values: input });
            expect(credentials.create).toHaveBeenCalledWith({ clientSecret: input.clientSecret }, undefined);
            expect(control.createConnection).toHaveBeenCalledWith(expect.objectContaining({ methodKind: "google", driverKey: "generic-oidc", credentialRef: "authcred_runtime" }), undefined);
            expect(JSON.stringify(control.createConnection.mock.calls[0][0])).not.toContain(input.clientSecret);
        } finally { global.fetch = originalFetch; }
    });

    it("binds an unscoped Supabase onboarding plan to the default C-end Realm without creating a runtime Secret", async () => {
        const originalFetch = global.fetch;
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ keys: [{ kid: "test", alg: "ES256" }] }) })) as any;
        try {
            const planned = await service.createManualPlan({
                providerKind: "supabase",
                connectionKey: "supabase-manual",
                values: { issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json", audience: "authenticated" },
                actorId: "admin",
            });
            expect(planned.plan.actions).toContainEqual(expect.objectContaining({ action: "bind", resource: "auth-realm", key: "default-client" }));
            const result = await service.applyManual({
                runId: planned.runId,
                planVersion: planned.plan.version,
                providerKind: "supabase",
                connectionKey: "supabase-manual",
                values: { issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json", audience: "authenticated" },
                actorId: "admin",
            });
            expect(result.status).toBe("completed");
            expect(credentials.create).not.toHaveBeenCalled();
            expect(control.createConnection).toHaveBeenCalledWith(expect.objectContaining({ driverKey: "supabase-jwks", credentialRef: undefined }), "admin");
            expect(control.bindConnection).toHaveBeenCalledWith("default-client", { connectionId: "11", enabled: false, isDefault: false }, "admin");
        } finally {
            global.fetch = originalFetch;
        }
    });

    it("requires the original plan version and rejects changed input", async () => {
        const planned = await service.createManualPlan({
            providerKind: "supabase",
            connectionKey: "supabase-manual",
            values: { issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json", audience: "authenticated" },
        });
        await expect(service.applyManual({
            runId: planned.runId,
            planVersion: planned.plan.version,
            providerKind: "supabase",
            connectionKey: "supabase-manual",
            values: { issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://evil.example/jwks", audience: "authenticated" },
        })).rejects.toThrow("does not match");
    });

    it("creates the optional built-in username-password Connection without a Secret or remote verification", async () => {
        const planned = await service.createManualPlan({
            providerKind: "username-password",
            connectionKey: "username-password",
            values: {},
            actorId: "admin",
        });
        expect(planned.plan.actions).toContainEqual(expect.objectContaining({ action: "create", key: "username-password", summary: "启用内置用户名密码登录方式" }));
        const result = await service.applyManual({
            runId: planned.runId,
            planVersion: planned.plan.version,
            providerKind: "username-password",
            connectionKey: "username-password",
            values: {},
            actorId: "admin",
        });
        expect(result.status).toBe("completed");
        expect(credentials.create).not.toHaveBeenCalled();
        expect(control.createConnection).toHaveBeenCalledWith(expect.objectContaining({
            connectionKey: "username-password",
            driverKey: "local-password",
            publicConfig: expect.objectContaining({ version: 1, loginIdentifiers: ["username", "email", "phone"] }),
        }), "admin");
        expect(control.bindConnection).toHaveBeenCalledWith("default-client", { connectionId: "11", enabled: true, isDefault: false }, "admin");
    });

    it("reuses an active identical plan and supports explicit cancellation", async () => {
        const first = await service.createManualPlan({
            providerKind: "supabase",
            connectionKey: "supabase-idempotent",
            values: { issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json", audience: "authenticated" },
        });
        const second = await service.createManualPlan({
            providerKind: "supabase",
            connectionKey: "supabase-idempotent",
            values: { issuer: "https://project.supabase.co/auth/v1", jwksUrl: "https://project.supabase.co/auth/v1/.well-known/jwks.json", audience: "authenticated" },
        });
        expect(second.runId).toBe(first.runId);
        await expect(service.cancel(first.runId, "admin")).resolves.toMatchObject({ status: "cancelled" });
        expect((await service.getRun(first.runId)).status).toBe("cancelled");
    });
});
