import { SupabaseManagementAdapter } from "../supabase-management.adapter";
import { ProviderManagementError, assertSafeSettingsOutput } from "@mosaic-base/auth-provider-contract";

describe("Supabase settings observable writes", () => {
    const original = global.fetch;
    const context: any = { providerKind: "supabase", integrationKey: "fixture", publicConfig: { projectRef: "abcdefghijklmnopqrst", redirectUri: "http://localhost:8084/api/auth/callback" } };
    const adapter = new SupabaseManagementAdapter({ get: () => "fixture-encryption-key" } as any);
    const token: any = { accessToken: "access" };
    let body: any;
    let writes: any[];
    beforeEach(() => {
        body = { external_google_enabled: false, external_google_client_id: "fixture.apps.googleusercontent.com", external_google_secret: "existing-secret", uri_allow_list: "https://existing.example/callback", smtp_pass: "smtp-secret" };
        writes = [];
        global.fetch = jest.fn(async (_url, init: any) => {
            if (init.method === "PATCH") { const patch = JSON.parse(init.body); writes.push(patch); Object.assign(body, patch); }
            return { ok: true, json: async () => ({ ...body }) } as any;
        });
    });
    afterEach(() => global.fetch = original);
    it("redacts secrets, detects secret rotation without publishing material and updates only selected fields", async () => {
        const current = await adapter.readSettings(token, context);
        assertSafeSettingsOutput(current);
        expect(JSON.stringify(current)).not.toMatch(/existing-secret|smtp-secret/);
        const change = { operationKey: "google.configure", expectedRevision: current.revision, input: { enabled: true, secret: "" } };
        expect(adapter.validateSettingsChange(context, current, change).changes).toEqual([{ field: "googleEnabled", before: false, after: true }]);
        await adapter.updateSettings(token, context, current, change);
        expect(writes).toEqual([{ external_google_enabled: true }]);
        expect(body.smtp_pass).toBe("smtp-secret");
        const after = await adapter.readSettings(token, context);
        body.external_google_secret = "rotated";
        expect((await adapter.readSettings(token, context)).methodRevisions.google).not.toBe(after.methodRevisions.google);
    });
    it("preserves existing redirects, appends only the fixed callback and rejects arbitrary input", async () => {
        const current = await adapter.readSettings(token, context);
        const change = { operationKey: "redirects.ensure-platform-callback", expectedRevision: current.revision, input: {} };
        await adapter.updateSettings(token, context, current, change);
        expect(writes[0]).toEqual({ uri_allow_list: "https://existing.example/callback,http://localhost:8084/api/auth/callback" });
        const after = await adapter.readSettings(token, context);
        expect(after.methodRevisions.google).toBe(current.methodRevisions.google);
        expect(() => adapter.validateSettingsChange(context, current, { ...change, input: { redirectUri: "https://attacker.example" } })).toThrow();
        expect(() => adapter.validateSettingsChange(context, current, { ...change, operationKey: "github.configure" })).toThrow();
    });
    it("does not enable Google without credentials and rejects unknown fields", async () => {
        body.external_google_secret = "";
        const current = await adapter.readSettings(token, context);
        const change = { operationKey: "google.configure", expectedRevision: current.revision, input: { enabled: true } };
        expect(() => adapter.validateSettingsChange(context, current, change)).toThrow("补齐");
        expect(() => adapter.validateSettingsChange(context, current, { ...change, input: { projectRef: "other" } })).toThrow("未知");
        expect(() => adapter.dashboardUrl({ ...context, publicConfig: { projectRef: "../other" } })).toThrow();
    });
    it("maps authorization rejection and scope denial to safe status", async () => {
        for (const [status, reason] of [[401, "reauthorization_required"], [403, "scope_insufficient"]] as const) {
            global.fetch = jest.fn(async () => ({ ok: false, status, json: async () => ({ secret: "do-not-use" }) })) as any;
            await expect(adapter.readSettings(token, context)).rejects.toMatchObject({ reasonCode: reason });
        }
        global.fetch = jest.fn(async () => { throw new Error("raw-secret-network-error"); });
        await expect(adapter.readSettings(token, context)).rejects.toEqual(new ProviderManagementError("provider_management_unavailable"));
    });
});
