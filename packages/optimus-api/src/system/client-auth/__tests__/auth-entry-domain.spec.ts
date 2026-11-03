import { AuthEntryDomain, authEntryDomainOf, parseAuthEntryDomain } from "../auth-entry-domain";
import { BUILTIN_APPLICATION_KEYS } from "../entities/auth-application.entity";

describe("应用归属映射层（entry-domain → applicationKey）", () => {
    it("pins enum literals to the built-in application keys", () => {
        expect(AuthEntryDomain.CLIENT).toBe(BUILTIN_APPLICATION_KEYS.client);
        expect(AuthEntryDomain.ADMIN).toBe(BUILTIN_APPLICATION_KEYS.admin);
    });

    it("reads row-level applicationKey with fail-closed client fallback", () => {
        expect(authEntryDomainOf({ applicationKey: "admin-app" })).toBe(AuthEntryDomain.ADMIN);
        expect(authEntryDomainOf({ applicationKey: "client-app" })).toBe(AuthEntryDomain.CLIENT);
        expect(authEntryDomainOf({ applicationKey: "partner-console" })).toBe(AuthEntryDomain.CLIENT);
        expect(authEntryDomainOf({})).toBe(AuthEntryDomain.CLIENT);
        expect(authEntryDomainOf(null)).toBe(AuthEntryDomain.CLIENT);
    });

    it("parses both legacy domain literals and application keys", () => {
        expect(parseAuthEntryDomain(undefined)).toBe(AuthEntryDomain.CLIENT);
        expect(parseAuthEntryDomain("client")).toBe(AuthEntryDomain.CLIENT);
        expect(parseAuthEntryDomain("admin")).toBe(AuthEntryDomain.ADMIN);
        expect(parseAuthEntryDomain("client-app")).toBe(AuthEntryDomain.CLIENT);
        expect(parseAuthEntryDomain("admin-app")).toBe(AuthEntryDomain.ADMIN);
        expect(parseAuthEntryDomain("partner-console")).toBeNull();
    });
});
