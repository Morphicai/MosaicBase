import { AuthSsoDiscoveryService } from "../auth-sso-discovery.service";

describe("AuthSsoDiscoveryService", () => {
    function setup(text?: ConstructorParameters<typeof AuthSsoDiscoveryService>[5]) {
        const connections: any[] = [];
        const realms: any[] = [];
        const bindings: any[] = [];
        const integrations: any[] = [];
        const store = new Map<string, unknown>();
        const state = {
            get: jest.fn(async (_ns: string, key: string) => store.has(key) ? { hit: true, value: store.get(key) } : { hit: false }),
            set: jest.fn(async (_ns: string, key: string, value: unknown) => { store.set(key, value); }),
            delete: jest.fn(async (_ns: string, key: string) => { store.delete(key); }),
        } as any;
        const repo = (rows: any[]) => ({ find: jest.fn(async () => rows) }) as any;
        const service = new AuthSsoDiscoveryService(repo(connections), repo(realms), repo(bindings), repo(integrations), state, text);
        return { service, connections, realms, bindings, integrations, store, state };
    }

    const realm = (realmId: string, realmKey: string, enabled = true, applicationKey = "client-app") =>
        ({ realmId, realmKey, enabled, applicationKey });
    const connection = (connectionId: string, connectionKey: string, loginDomains: string[], extra: Record<string, unknown> = {}) =>
        ({ connectionId, connectionKey, displayName: connectionKey.toUpperCase(), enabled: true, archivedAt: null, publicConfig: { loginDomains, ...extra } });
    const binding = (realmConnectionId: string, realmId: string, connectionId: string, extra: Record<string, unknown> = {}) =>
        ({ realmConnectionId, realmId, connectionId, enabled: true, isDefault: false, displayOrder: 0, ...extra });

    it("routes an exact domain match to the bound realm and surfaces enforcement", async () => {
        const { service, connections, realms, bindings } = setup();
        realms.push(realm("1", "app"));
        connections.push(connection("10", "corp-idp", ["corp.com"], { ssoEnforced: true }));
        bindings.push(binding("100", "1", "10"));
        await expect(service.discover("alice@corp.com")).resolves.toEqual({
            mode: "sso", realmKey: "app", connectionKey: "corp-idp", displayName: "CORP-IDP", enforced: true,
        });
        await expect(service.discover("BOB@CORP.COM")).resolves.toMatchObject({ mode: "sso", connectionKey: "corp-idp" });
    });

    it("returns default for unknown domains and non-email identifiers without leaking parsing differences", async () => {
        const { service, connections, realms, bindings } = setup();
        realms.push(realm("1", "app"));
        connections.push(connection("10", "corp-idp", ["corp.com"]));
        bindings.push(binding("100", "1", "10"));
        await expect(service.discover("carol@unknown.example")).resolves.toEqual({ mode: "default" });
        await expect(service.discover("not-an-email")).resolves.toEqual({ mode: "default" });
        await expect(service.discover("a@localhost")).resolves.toEqual({ mode: "default" });
        await expect(service.discover("")).resolves.toEqual({ mode: "default" });
        await expect(service.discover(42)).resolves.toEqual({ mode: "default" });
    });

    it("localizes the selected publication without caching one visitor's display name for another", async () => {
        const text = { resolve: jest.fn(async (_: unknown, locale: string) => [{ text: locale === "zh-CN" ? "企业登录" : "Company sign-in", locale }]) };
        const { service, connections, realms, bindings, state } = setup(text as unknown as ConstructorParameters<typeof AuthSsoDiscoveryService>[5]);
        realms.push(realm("1", "app"));
        connections.push(connection("10", "corp-idp", ["corp.com"], { ssoEnforced: true }));
        bindings.push(binding("100", "1", "10", { bindingConfig: { displayNameReference: {
            kind: "message", namespace: "portal", key: "auth.company", fallback: { text: "Company sign-in", locale: "en-US" },
        } } }));
        const route = { mode: "sso", realmKey: "app", connectionKey: "corp-idp", enforced: true };
        await expect(service.discover("alice@corp.com", "zh-CN")).resolves.toEqual({ ...route, displayName: "企业登录" });
        await expect(service.discover("alice@corp.com", "en-US")).resolves.toEqual({ ...route, displayName: "Company sign-in" });
        expect(state.set).toHaveBeenCalledTimes(1);
    });

    it("never consults accounts: identical answers regardless of the local part", async () => {
        const { service, connections, realms, bindings } = setup();
        realms.push(realm("1", "app"));
        connections.push(connection("10", "corp-idp", ["corp.com"]));
        bindings.push(binding("100", "1", "10"));
        const first = await service.discover("real-user@corp.com");
        const second = await service.discover("definitely-not-a-user@corp.com");
        expect(JSON.stringify(first)).toBe(JSON.stringify(second));
        expect(JSON.stringify(first)).not.toContain("user");
    });

    it("excludes disabled, archived, admin-domain connections and unbound or disabled realms", async () => {
        const { service, connections, realms, bindings } = setup();
        realms.push(realm("1", "app"), realm("2", "disabled-realm", false), realm("3", "console", true, "admin-app"));
        connections.push(
            connection("10", "corp-idp", ["corp.com"]),
            { ...connection("11", "disabled-idp", ["off.example"]), enabled: false },
            { ...connection("12", "archived-idp", ["old.example"]), archivedAt: new Date() },
            { ...connection("13", "admin-idp", ["admin-only.example"]), applicationKey: "admin-app" },
            connection("14", "unbound-idp", ["orphan.example"]),
            connection("15", "paused-binding", ["paused.example"]),
        );
        bindings.push(
            binding("100", "1", "10"),
            binding("101", "3", "13"),
            binding("102", "1", "15", { enabled: false }),
            binding("103", "2", "10"),
        );
        for (const identifier of ["a@off.example", "a@old.example", "a@admin-only.example", "a@orphan.example", "a@paused.example"]) {
            await expect(service.discover(identifier)).resolves.toEqual({ mode: "default" });
        }
        await expect(service.discover("a@corp.com")).resolves.toMatchObject({ mode: "sso", connectionKey: "corp-idp" });
    });

    it("prefers the default binding realm and falls back deterministically", async () => {
        const { service, connections, realms, bindings } = setup();
        realms.push(realm("1", "app"), realm("2", "app-alt"));
        connections.push(connection("10", "corp-idp", ["corp.com"]));
        bindings.push(binding("100", "2", "10"), binding("101", "1", "10", { isDefault: true }));
        await expect(service.discover("a@corp.com")).resolves.toMatchObject({ realmKey: "app" });
        // 无默认时按 displayOrder 取首个,结果确定
        const second = setup();
        second.realms.push(realm("1", "zeta"), realm("2", "alpha"));
        second.connections.push(connection("10", "corp-idp", ["corp.com"]));
        second.bindings.push(binding("100", "1", "10", { displayOrder: 9 }), binding("101", "2", "10", { displayOrder: 1 }));
        await expect(second.service.discover("a@corp.com")).resolves.toMatchObject({ realmKey: "alpha" });
    });

    it("serves from the cache until the control plane invalidates it", async () => {
        const { service, connections, realms, bindings, state, store } = setup();
        realms.push(realm("1", "app"));
        connections.push(connection("10", "corp-idp", ["corp.com"]));
        bindings.push(binding("100", "1", "10"));
        await service.discover("a@corp.com");
        await service.discover("a@corp.com");
        expect(state.set).toHaveBeenCalledTimes(1);
        expect(state.get).toHaveBeenCalledTimes(2);
        // 缓存未被失效时,新域名仍走旧目录(至多一个 TTL 周期)
        connections.push(connection("11", "new-idp", ["new.example"]));
        bindings.push(binding("101", "1", "11"));
        await expect(service.discover("a@new.example")).resolves.toEqual({ mode: "default" });
        // 控制面写入后失效,新域名即刻可路由
        await service.invalidate();
        expect(store.size).toBe(0);
        await expect(service.discover("a@new.example")).resolves.toMatchObject({ mode: "sso", connectionKey: "new-idp" });
    });

    it("reads declarations from the method layer only: derived connections without their own declaration do not route", async () => {
        const { service, connections, realms, bindings } = setup();
        realms.push(realm("1", "app"));
        // 派生 Connection(publicConfig 为空、integrationId 指向来源)不继承来源声明——
        // 来源层不承载消费策略,声明唯一权威在方式层。
        connections.push({ ...connection("10", "corp-idp", []), integrationId: "500", publicConfig: {} });
        bindings.push(binding("100", "1", "10"));
        await expect(service.discover("alice@corp.com")).resolves.toEqual({ mode: "default" });
    });

    it("enforced flag comes from the method layer declaration itself", async () => {
        const { service, connections, realms, bindings } = setup();
        realms.push(realm("1", "app"));
        connections.push(connection("10", "corp-idp", ["corp.com"], { ssoEnforced: true }));
        bindings.push(binding("100", "1", "10"));
        await expect(service.discover("alice@corp.com")).resolves.toMatchObject({ mode: "sso", enforced: true });
    });

    it("falls back to default when the directory cannot be loaded", async () => {
        const { service, state } = setup();
        state.get.mockRejectedValue(new Error("cache unavailable"));
        await expect(service.discover("a@corp.com")).resolves.toEqual({ mode: "default" });
    });

    it("tolerates an invalidation failure without breaking discovery", async () => {
        const { service, connections, realms, bindings, state } = setup();
        state.delete.mockRejectedValue(new Error("delete failed"));
        realms.push(realm("1", "app"));
        connections.push(connection("10", "corp-idp", ["corp.com"]));
        bindings.push(binding("100", "1", "10"));
        await expect(service.invalidate()).resolves.toBeUndefined();
        await expect(service.discover("a@corp.com")).resolves.toMatchObject({ mode: "sso" });
    });
});
