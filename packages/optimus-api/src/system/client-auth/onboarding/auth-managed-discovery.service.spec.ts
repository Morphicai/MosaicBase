import { AuthManagedDiscoveryService } from "./auth-managed-discovery.service";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";

function repository() {
    const records: any[] = [];
    return {
        create: jest.fn((value) => value),
        save: jest.fn(async (value) => { const saved = { ...value, createdAt: value.createdAt || new Date() }; records.push(saved); return saved; }),
        findOne: jest.fn(async ({ where }: any) => records.find((record) => Object.entries(where).every(([key, value]) => record[key] === value)) || null),
    } as any;
}

describe("AuthManagedDiscoveryService", () => {
    it("discovers a redacted Supabase project and persists only a credential reference", async () => {
        const integrations = repository();
        const runs = repository();
        const plans = repository();
        const credentials = { create: jest.fn(async () => ({ credentialRef: "authcred_provisioning" })) } as any;
        const originalFetch = global.fetch;
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ref: "abcdefghijklmnopqrst", name: "Test" }) })) as any;
        try {
            const control = { createConnection: jest.fn(async () => ({ connectionId: "connection-1" })), bindConnection: jest.fn(async () => ({ realmConnectionId: "binding-1" })) } as any;
            const service = new AuthManagedDiscoveryService(integrations, runs, plans, credentials, new ProviderOnboardingRegistry(), control, { createLog: jest.fn(async () => undefined) } as any);
            const result = await service.discover({ providerKind: "supabase", integrationKey: "supabase-test", provisioningPayload: { projectRef: "abcdefghijklmnopqrst", accessToken: "secret-token" }, actorId: "admin" });
            expect(result.integration.provisioningCredentialRef).toBe("authcred_provisioning");
            expect(JSON.stringify(result)).not.toContain("secret-token");
            expect(result.plan.actions).toContainEqual(expect.objectContaining({ action: "bind", resource: "auth-realm", key: "default-client" }));
            expect(credentials.create).toHaveBeenCalledWith({ projectRef: "abcdefghijklmnopqrst", accessToken: "secret-token" }, "admin");
            await service.apply({ runId: result.runId, planVersion: result.plan.version, providerKind: "supabase", connectionKey: "supabase-abcdefghijklmnopqrst", actorId: "admin" });
            expect(control.bindConnection).toHaveBeenCalledWith("default-client", { connectionId: "connection-1", isDefault: false }, "admin");
        } finally {
            global.fetch = originalFetch;
        }
    });

    it("rejects retargeting a managed preview to another Realm during apply", async () => {
        const integrations = repository();
        const runs = repository();
        const plans = repository();
        const originalFetch = global.fetch;
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ref: "abcdefghijklmnopqrst" }) })) as any;
        try {
            const control = { createConnection: jest.fn(), bindConnection: jest.fn() } as any;
            const service = new AuthManagedDiscoveryService(integrations, runs, plans, { create: jest.fn(async () => ({ credentialRef: "authcred_provisioning" })) } as any, new ProviderOnboardingRegistry(), control, { createLog: jest.fn(async () => undefined) } as any);
            const result = await service.discover({ providerKind: "supabase", integrationKey: "supabase-target-test", provisioningPayload: { projectRef: "abcdefghijklmnopqrst", accessToken: "secret-token" } });
            await expect(service.apply({ runId: result.runId, planVersion: result.plan.version, providerKind: "supabase", connectionKey: "supabase-abcdefghijklmnopqrst", realmKey: "another-app" })).rejects.toThrow("does not match the preview plan");
            expect(control.createConnection).not.toHaveBeenCalled();
        } finally {
            global.fetch = originalFetch;
        }
    });
});
