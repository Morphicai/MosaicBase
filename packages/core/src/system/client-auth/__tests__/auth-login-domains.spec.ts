import { BadRequestException } from "@nestjs/common";
import { collectLoginDomainClaims, connectionLoginDomains, connectionSsoEnforced, normalizeLoginDomains, normalizeLoginPolicy, publishedConnectionIdsFor } from "../auth-login-domains";
import { AppHttpCode } from "../../../shared/enums/code.enum";

describe("auth login domains", () => {
    it("normalizes case, spacing and root dot and deduplicates domains", () => {
        expect(normalizeLoginDomains(["Corp.COM", " mail.Example.com ", "corp.com."])).toEqual(["corp.com", "mail.example.com"]);
    });

    it("accepts an empty or missing declaration", () => {
        expect(normalizeLoginDomains(undefined)).toEqual([]);
        expect(normalizeLoginDomains(null)).toEqual([]);
        expect(normalizeLoginDomains([])).toEqual([]);
    });

    it.each([
        ["wildcard", ["*.corp.com"]],
        ["port", ["corp.com:443"]],
        ["scheme", ["https://corp.com"]],
        ["path", ["corp.com/login"]],
        ["single label", ["localhost"]],
        ["empty entry", ["corp.com", ""]],
        ["space inside", ["cor p.com"]],
        ["non-string", [42]],
        ["non-array", "corp.com"],
        ["overlong", [`${"a".repeat(250)}.com`]],
    ])("rejects %s", (_label, input) => {
        expect(() => normalizeLoginDomains(input)).toThrow(BadRequestException);
    });

    it("normalizes the login policy and requires a domain before enforcement", () => {
        expect(normalizeLoginPolicy({ issuer: "https://idp", loginDomains: ["Corp.com"] })).toMatchObject({ issuer: "https://idp", loginDomains: ["corp.com"], ssoEnforced: false });
        expect(() => normalizeLoginPolicy({ ssoEnforced: true })).toThrow("至少声明一个登录域名");
        expect(() => normalizeLoginPolicy({ ssoEnforced: "yes" })).toThrow("布尔值");
        expect(normalizeLoginPolicy({ issuer: "https://idp" })).toEqual({ issuer: "https://idp" });
    });

    it("tolerates dirty stored values when reading a connection's domains", () => {
        expect(connectionLoginDomains({ loginDomains: ["Corp.com", 7, ""] })).toEqual(["corp.com"]);
        expect(connectionLoginDomains(null)).toEqual([]);
        expect(connectionSsoEnforced({ ssoEnforced: true })).toBe(true);
        expect(connectionSsoEnforced({})).toBe(false);
    });

    it("reserves a stable business code for forced SSO that does not collide with neighbours", () => {
        expect(AppHttpCode.SSO_REQUIRED).toBe(200007);
        expect(AppHttpCode.LOGIN_RATE_LIMITED).toBe(200006);
        expect(AppHttpCode.LOGIN_CHALLENGE_REQUIRED).toBe(200005);
        expect(new Set(Object.values(AppHttpCode)).size).toBe(Object.keys(AppHttpCode).length);
    });

    describe("collectLoginDomainClaims", () => {
        const connection = (overrides: Record<string, unknown>) => ({
            connectionId: "1", connectionKey: "corp-idp", enabled: true, archivedAt: null, applicationKey: "client-app",
            integrationId: null, publicConfig: {}, ...overrides,
        }) as never;

        it("reads declarations from the connection (method) layer only", () => {
            const claims = collectLoginDomainClaims([
                connection({ integrationId: "7", publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true } }),
                connection({ connectionId: "2", connectionKey: "standalone", publicConfig: { loginDomains: ["stand.alone"] } }),
            ]);
            expect(claims).toEqual([
                { connectionId: "1", connectionKey: "corp-idp", loginDomains: ["corp.com"], ssoEnforced: true },
                { connectionId: "2", connectionKey: "standalone", loginDomains: ["stand.alone"], ssoEnforced: false },
            ]);
        });

        it("does not merge anything from the source layer: derived connections without their own declaration do not participate", () => {
            const claims = collectLoginDomainClaims([
                connection({ integrationId: "7" }),
                connection({ connectionId: "2", connectionKey: "paused", integrationId: "8", enabled: false, publicConfig: { loginDomains: ["paused.example"] } }),
            ]);
            expect(claims).toEqual([]);
        });

        it("ignores disabled, archived connections and connections without domains", () => {
            const claims = collectLoginDomainClaims([
                connection({ enabled: false, publicConfig: { loginDomains: ["off.example"] } }),
                connection({ connectionId: "2", connectionKey: "archived", archivedAt: new Date(), publicConfig: { loginDomains: ["old.example"] } }),
                connection({ connectionId: "4", connectionKey: "plain" }),
            ]);
            expect(claims).toEqual([]);
        });
    });

    describe("publishedConnectionIdsFor", () => {
        const realmRow = (realmId: string, applicationKey: string, enabled = true) => ({ realmId, enabled, applicationKey });
        const bindingRow = (realmId: string, connectionId: string, enabled = true) => ({ realmId, connectionId, enabled });

        it("includes only methods published to enabled realms of the requested application (D9)", () => {
            const realms = [realmRow("r1", "client-app"), realmRow("r2", "admin-app"), realmRow("r3", "client-app", false)];
            const bindings = [
                bindingRow("r1", "c-client"),
                bindingRow("r2", "c-admin"),
                bindingRow("r2", "c-shared"), bindingRow("r1", "c-shared"),
                bindingRow("r3", "c-disabled-realm"),
                { realmId: "r1", connectionId: "c-disabled-binding", enabled: false },
            ];
            expect(Array.from(publishedConnectionIdsFor(bindings as never, realms as never, "client-app")).sort()).toEqual(["c-client", "c-shared"]);
            expect(Array.from(publishedConnectionIdsFor(bindings as never, realms as never, "admin-app")).sort()).toEqual(["c-admin", "c-shared"]);
        });

        it("keeps third-party applications in their own bucket (identity-application-model)", () => {
            const realms = [realmRow("r1", "client-app"), realmRow("r2", "partner-app"), realmRow("r3", "admin-app")];
            const bindings = [bindingRow("r2", "c-partner"), bindingRow("r1", "c-client")];
            expect(Array.from(publishedConnectionIdsFor(bindings as never, realms as never, "partner-app"))).toEqual(["c-partner"]);
            expect(Array.from(publishedConnectionIdsFor(bindings as never, realms as never, "client-app"))).toEqual(["c-client"]);
            // 未注册/未知应用 key 不折叠进任何内置桶
            expect(Array.from(publishedConnectionIdsFor(bindings as never, realms as never, "unknown-app"))).toEqual([]);
        });
    });
});
