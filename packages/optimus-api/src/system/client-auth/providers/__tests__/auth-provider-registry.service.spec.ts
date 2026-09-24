import { BadRequestException } from "@nestjs/common";
import { AuthProviderRegistry } from "../auth-provider-registry.service";

const driver = (driverKey: string): any => ({
    driverKey,
    begin: async () => ({ kind: "challenge" }),
    complete: async () => ({ connectionId: "c", issuer: "issuer", subject: "sub", authenticatedAt: new Date(), evidence: { protocol: "test" } }),
});

describe("AuthProviderRegistry", () => {
    const originalNpmAllowlist = process.env.AUTH_NPM_PROVIDER_ALLOWLIST;

    afterEach(() => {
        if (originalNpmAllowlist === undefined) delete process.env.AUTH_NPM_PROVIDER_ALLOWLIST;
        else process.env.AUTH_NPM_PROVIDER_ALLOWLIST = originalNpmAllowlist;
    });

    it("only runs allowlisted registered drivers", () => {
        const registry = new AuthProviderRegistry();
        registry.initialize([driver("generic-oidc")]);
        expect(registry.get("generic-oidc")).toBeDefined();
        expect(() => registry.get("not-installed")).toThrow(BadRequestException);
        expect(() => registry.initialize([driver("not-allowlisted")])).toThrow("not allowlisted");
    });

    it("rejects duplicate drivers", () => {
        const registry = new AuthProviderRegistry();
        expect(() => registry.initialize([driver("generic-oidc"), driver("generic-oidc")])).toThrow("registered twice");
    });

    it("requires every deployment-allowlisted npm Driver to be installed at startup", () => {
        process.env.AUTH_NPM_PROVIDER_ALLOWLIST = "mock-identity";
        expect(() => new AuthProviderRegistry().initialize([driver("generic-oidc")])).toThrow("not installed");

        const registry = new AuthProviderRegistry();
        registry.initialize([driver("generic-oidc"), driver("mock-identity")]);
        expect(registry.get("mock-identity")).toBeDefined();
    });
});
