import { SupabaseRuntimeSettingsProbe } from "../supabase-runtime-settings.probe";

describe("SupabaseRuntimeSettingsProbe", () => {
    const originalFetch = global.fetch;
    afterEach(() => { global.fetch = originalFetch; });

    it("maps public runtime settings to provider methods without a management token", async () => {
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ external: { google: true, github: false, email: true, phone: false } }) })) as any;
        const result = await new SupabaseRuntimeSettingsProbe().probe({
            providerKind: "supabase",
            connection: { connectionId: "c1", connectionKey: "supabase-google", driverKey: "supabase-google", publicConfig: { projectUrl: "https://project.supabase.co" }, configFingerprint: "fp", secrets: { clientKey: "sb_publishable_test" } },
            context: {},
        });
        expect(result.status).toBe("ready");
        expect(result.methods).toEqual(expect.arrayContaining([
            expect.objectContaining({ methodKey: "google", upstreamState: "enabled" }),
            expect.objectContaining({ methodKey: "github", upstreamState: "disabled" }),
        ]));
        expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe("https://project.supabase.co/auth/v1/settings");
        expect((global.fetch as jest.Mock).mock.calls[0][1].headers.apikey).toBe("sb_publishable_test");
    });

    it("fails closed as unknown when the runtime key is missing or settings are unavailable", async () => {
        const probe = new SupabaseRuntimeSettingsProbe();
        await expect(probe.probe({ providerKind: "supabase", connection: { connectionId: "c1", connectionKey: "supabase", driverKey: "supabase-google", publicConfig: { projectUrl: "https://project.supabase.co" } }, context: {} })).resolves.toMatchObject({ status: "unknown", reasonCode: "runtime_client_key_missing" });
        global.fetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })) as any;
        await expect(probe.probe({ providerKind: "supabase", connection: { connectionId: "c1", connectionKey: "supabase", driverKey: "supabase-google", publicConfig: { projectUrl: "https://project.supabase.co" }, secrets: { clientKey: "sb_publishable_fixture" } }, context: {} })).resolves.toMatchObject({ status: "unknown", reasonCode: "runtime_settings_unavailable" });
    });
});
