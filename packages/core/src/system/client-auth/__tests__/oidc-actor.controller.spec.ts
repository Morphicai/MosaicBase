import { ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AUTH_MODE_KEY } from "../../../shared/decorators/auth-mode.decorator";
import { AuthMode } from "../../../shared/enums/auth-mode.enum";
import { REQUIRED_GRANT_KEY } from "../../../shared/decorators/require-grant.decorator";
import { defaultGrantsFor, GRANT_CODES } from "../../service-ops/service-trust.constants";
import { OidcActorController, parseOidcActorBindings } from "../oidc-actor.controller";

jest.mock("../../../shared/libs/log4js/log4j.util", () => ({ Logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

describe("OidcActorController", () => {
    function setup(env: Record<string, string | undefined> = {}) {
        const sessions = {
            readVerifiedOidcActor: jest.fn(async () => ({
                issuer: "https://idp.example.com",
                subject: "ext-user-1",
                realmKey: "app-realm",
                connectionKey: "corp-oidc",
                expiresAt: new Date(Date.now() + 20_000).toISOString(),
            })),
        };
        const config = {
            get: jest.fn((key: string) => env[key]),
        };
        const controller = new OidcActorController(config as any, sessions as any);
        return { controller, sessions, config };
    }

    function mockRequest(options: { serviceKey?: string; audience?: string; cookieToken?: string } = {}) {
        return {
            service: options.serviceKey ? { key: options.serviceKey } : undefined,
            cookies: options.cookieToken ? { clientAccessToken: options.cookieToken } : {},
            get: (name: string) => (name.toLowerCase() === "x-mosaic-audience" ? options.audience : undefined),
        } as any;
    }

    it("requires explicit-only auth:oidc-actor:read grant and @ServiceAuth()", () => {
        const reflector = new Reflector();
        expect(GRANT_CODES).toContain("auth:oidc-actor:read");
        expect(defaultGrantsFor("first-party")).not.toContain("auth:oidc-actor:read");
        expect(reflector.get(REQUIRED_GRANT_KEY, OidcActorController.prototype.read)).toBe("auth:oidc-actor:read");
        expect(reflector.get(AUTH_MODE_KEY, OidcActorController.prototype.read)).toBe(AuthMode.SERVICE);
    });

    it("parses MOSAIC_OIDC_ACTOR_BINDINGS fail-closed on malformed, duplicate, or insecure entries", () => {
        const valid = [{
            serviceKey: "svc-alpha",
            realmKey: "app-realm",
            connectionKey: "corp-oidc",
            issuer: "https://idp.example.com",
        }];
        expect(parseOidcActorBindings(JSON.stringify(valid), false)).toEqual(valid);
        expect(parseOidcActorBindings(undefined, false)).toEqual([]);
        expect(parseOidcActorBindings("not-json", false)).toEqual([]);
        expect(parseOidcActorBindings("{}", false)).toEqual([]);
        // Extra or missing fields fail closed across the entire config.
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], extra: true }]), false)).toEqual([]);
        expect(parseOidcActorBindings(JSON.stringify([{ serviceKey: "svc-alpha", realmKey: "app-realm", connectionKey: "corp-oidc" }]), false)).toEqual([]);
        // Duplicate (serviceKey, realmKey, connectionKey) fails closed.
        expect(parseOidcActorBindings(JSON.stringify([valid[0], { ...valid[0], issuer: "https://other.example.com" }]), false)).toEqual([]);
        // HTTP issuer rejected in production; localhost HTTP allowed only when allowLocalHttp=true.
        const localHttp = [{ ...valid[0], issuer: "http://127.0.0.1:4000" }];
        expect(parseOidcActorBindings(JSON.stringify(localHttp), false)).toEqual([]);
        expect(parseOidcActorBindings(JSON.stringify(localHttp), true)).toEqual(localHttp);
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], issuer: "http://idp.example.com" }]), true)).toEqual([]);
        // Query/hash/credentials in issuer URL are rejected.
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], issuer: "https://idp.example.com?a=1" }]), true)).toEqual([]);
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], issuer: "https://user:pass@idp.example.com" }]), true)).toEqual([]);
        // Trailing slash, whitespace/control chars, uppercase host, and default port are rejected fail-closed.
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], issuer: "https://idp.example.com/" }]), true)).toEqual([]);
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], issuer: " https://idp.example.com\n " }]), true)).toEqual([]);
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], issuer: "https://IDP.EXAMPLE.COM" }]), true)).toEqual([]);
        expect(parseOidcActorBindings(JSON.stringify([{ ...valid[0], issuer: "https://idp.example.com:443" }]), true)).toEqual([]);
    });

    it("enforces audience, body keys, and single-binding cookie fallback", async () => {
        const bindings = JSON.stringify([{
            serviceKey: "svc-alpha",
            realmKey: "app-realm",
            connectionKey: "corp-oidc",
            issuer: "https://idp.example.com",
        }]);
        const { controller, sessions } = setup({ NODE_ENV: "production", MOSAIC_OIDC_ACTOR_BINDINGS: bindings });

        await expect(controller.read(mockRequest({ serviceKey: "svc-alpha", audience: "wrong", cookieToken: "tok" }), {}))
            .rejects.toThrow(ForbiddenException);
        await expect(controller.read(mockRequest({ audience: "mosaic-internal", cookieToken: "tok" }), {}))
            .rejects.toThrow(ForbiddenException);
        await expect(controller.read(mockRequest({ serviceKey: "svc-alpha", audience: "mosaic-internal", cookieToken: "tok" }), { unknownKey: "x" }))
            .rejects.toThrow(ForbiddenException);
        await expect(controller.read(mockRequest({ serviceKey: "svc-alpha", audience: "mosaic-internal" }), {}))
            .rejects.toThrow(ForbiddenException);
        await expect(controller.read(mockRequest({ serviceKey: "svc-beta", audience: "mosaic-internal", cookieToken: "tok" }), {}))
            .rejects.toThrow(ForbiddenException);

        const result = await controller.read(
            mockRequest({ serviceKey: "svc-alpha", audience: "mosaic-internal", cookieToken: "cookie-jwt" }),
            {},
        );
        expect(sessions.readVerifiedOidcActor).toHaveBeenCalledWith("cookie-jwt", {
            realmKey: "app-realm",
            connectionKey: "corp-oidc",
            issuer: "https://idp.example.com",
        });
        expect(result).toMatchObject({ code: 200, data: { issuer: "https://idp.example.com", subject: "ext-user-1" } });
    });

    it("requires explicit selectors when multiple bindings exist and rejects mismatched or unverified actors", async () => {
        const bindings = JSON.stringify([
            { serviceKey: "svc-alpha", realmKey: "realm-a", connectionKey: "conn-a", issuer: "https://a.example.com" },
            { serviceKey: "svc-alpha", realmKey: "realm-b", connectionKey: "conn-b", issuer: "https://b.example.com" },
        ]);
        const { controller, sessions } = setup({ NODE_ENV: "production", MOSAIC_OIDC_ACTOR_BINDINGS: bindings });
        const req = mockRequest({ serviceKey: "svc-alpha", audience: "mosaic-internal" });

        // Omitting selectors fails closed when multiple bindings exist for the service.
        await expect(controller.read(req, { token: "body-jwt" })).rejects.toThrow(ForbiddenException);
        // Partial or mismatched selectors fail closed.
        await expect(controller.read(req, { token: "body-jwt", realmKey: "realm-a" })).rejects.toThrow(ForbiddenException);
        await expect(controller.read(req, {
            token: "body-jwt", realmKey: "realm-a", connectionKey: "conn-b", issuer: "https://a.example.com",
        })).rejects.toThrow(ForbiddenException);

        await controller.read(req, {
            token: "body-jwt", realmKey: "realm-b", connectionKey: "conn-b", issuer: "https://b.example.com",
        });
        expect(sessions.readVerifiedOidcActor).toHaveBeenCalledWith("body-jwt", {
            realmKey: "realm-b",
            connectionKey: "conn-b",
            issuer: "https://b.example.com",
        });

        sessions.readVerifiedOidcActor.mockResolvedValueOnce(null as any);
        await expect(controller.read(req, {
            token: "revoked-jwt", realmKey: "realm-b", connectionKey: "conn-b", issuer: "https://b.example.com",
        })).rejects.toThrow(ForbiddenException);
    });
});
