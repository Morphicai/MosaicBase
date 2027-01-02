import { AuthProviderController } from "../auth-provider.controller";
import { AuthSsoDiscoveryService } from "../auth-sso-discovery.service";
import { LoginProtectionService } from "../../user/login-protection.service";
import { linkRequired } from "../auth-link-error";

describe("AuthProviderController", () => {
    function setup() {
        const runtime: any = {
            begin: jest.fn(async () => ({ transactionId: "tx-1", expiresAt: new Date("2030-01-01"), mode: "form" })),
            publicConfig: jest.fn(async () => ({ realmKey: "default-client", name: "Default", version: "v1", methods: [{ connectionKey: "username-password", kind: "password", mode: "form" }] })),
            complete: jest.fn(async () => ({
                user: { userId: "u1", username: "external-user", passwordHash: "must-not-leak" },
                tokens: { accessToken: "platform-access", refreshToken: "platform-refresh", expiresIn: 60, sessionId: "sid" },
                completionRedirectUri: "/after-login",
            })),
            completeByProviderState: jest.fn(async () => ({
                user: { userId: "u1" },
                tokens: { accessToken: "platform-access", refreshToken: "platform-refresh", expiresIn: 60, sessionId: "sid" },
                completionRedirectUri: "/after-login",
            })),
            hasPendingLink: jest.fn(async () => true),
            completePendingLink: jest.fn(async () => ({ linked: true, userId: "u1" })),
        };
        const enrollment: any = { enroll: jest.fn(async () => ({ user: { userId: "u2", nickname: "Native User" }, tokens: { accessToken: "platform-access", refreshToken: "platform-refresh", expiresIn: 60, sessionId: "sid-2" } })) };
        const sessions: any = {
            siteLoginEnabled: jest.fn(() => false),
            revokeCenter: jest.fn(),
            publicProfile: jest.fn(async (user: any) => Object.fromEntries(Object.entries(user).filter(([key]) => key !== "passwordHash"))),
            rotateRefreshToken: jest.fn(async () => ({ accessToken: "platform-access", refreshToken: "platform-refresh", expiresIn: 60, sessionId: "sid-3" })),
            verifyAccessToken: jest.fn(async () => ({ user: { userId: "u1", username: "safe", passwordHash: "hidden" }, realm: "default-client", sid: "sid-1" })),
            revoke: jest.fn(async () => undefined),
            revokeRefreshToken: jest.fn(async () => undefined),
        };
        const controller = new AuthProviderController(runtime, enrollment, sessions, { get: jest.fn(() => undefined) } as any,
            { discover: jest.fn(async () => ({ mode: "default" })) } as any,
            { beforeSsoDiscover: jest.fn(async () => 0) } as any);
        const response: any = { cookie: jest.fn(), clearCookie: jest.fn(), setHeader: jest.fn(), redirect: jest.fn() };
        return { controller, runtime, enrollment, sessions, response };
    }

    it("only accepts bounded realm/transaction inputs and never returns tokens", async () => {
        const { controller, runtime, response } = setup();
        const started = await controller.begin("shop", { connectionKey: "supabase-main" }, { socket: { remoteAddress: "127.0.0.1" } } as never);
        expect(started.data).toEqual(expect.objectContaining({ transactionId: "tx-1" }));
        expect(runtime.begin).toHaveBeenCalledWith("shop", "supabase-main", "signIn", undefined);

        const completed = await controller.complete("tx-1", { accessToken: "external-token" }, { ip: "127.0.0.1" } as any, response);
        expect(completed.data).toEqual({ user: { userId: "u1", username: "external-user" } });
        expect(JSON.stringify(completed)).not.toContain("platform-access");
        expect(JSON.stringify(completed)).not.toContain("external-token");
        expect(response.cookie).toHaveBeenCalledTimes(2);
        expect(runtime.complete).toHaveBeenCalledWith("tx-1", { accessToken: "external-token" }, "127.0.0.1");
    });

    it("uses the fixed OIDC callback state and trusted runtime redirect", async () => {
        const { controller, runtime, response } = setup();
        await controller.callback("provider-state", "authorization-code", {} as any, response);
        expect(runtime.completeByProviderState).toHaveBeenCalledWith("provider-state", { state: "provider-state", code: "authorization-code" }, undefined);
        expect(response.redirect).toHaveBeenCalledWith("/after-login");
        expect(response.cookie).toHaveBeenCalledTimes(2);
    });

    it("returns a verified callback failure to the configured site without setting a session", async () => {
        const { controller, runtime, response } = setup();
        runtime.completeByProviderState.mockResolvedValueOnce({
            user: null, tokens: null, completionRedirectUri: "/auth/callback", callbackOutcome: "cancelled",
        });
        await controller.callback("provider-state", "", {} as any, response, "access_denied");
        expect(runtime.completeByProviderState).toHaveBeenCalledWith("provider-state", { state: "provider-state", code: "" }, "access_denied");
        expect(response.redirect).toHaveBeenCalledWith("/auth/callback?auth_result=cancelled");
        expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store, max-age=0");
        expect(response.cookie).not.toHaveBeenCalled();
    });

    it("keeps a pending link in a short httpOnly Cookie without issuing a platform session", async () => {
        const { controller, runtime, response } = setup();
        const id = "123e4567-e89b-42d3-a456-426614174000";
        runtime.complete.mockRejectedValueOnce(linkRequired(id));
        await expect(controller.complete(id, {}, { ip: "127.0.0.1" } as any, response)).rejects.toMatchObject({
            response: { code: "link_required", linkId: id },
        });
        expect(response.cookie).toHaveBeenCalledWith("authPendingLink", id, expect.objectContaining({ httpOnly: true, maxAge: 300000 }));
        expect(response.cookie).not.toHaveBeenCalledWith("clientAccessToken", expect.anything(), expect.anything());
        const pending = await controller.pendingLink({ cookies: { authPendingLink: id } } as any, response);
        expect(pending.data).toEqual({ required: true });
        const completed = await controller.completePendingLink({ cookies: { authPendingLink: id }, clientUser: {
            userId: "u1", identityDomainId: "d1", connectionId: "old", authenticatedAt: new Date(),
        } } as any, response);
        expect(completed.data).toEqual({ linked: true, userId: "u1" });
        expect(response.clearCookie).toHaveBeenCalledWith("authPendingLink", expect.anything());
    });

    it("redirects a pending OIDC callback without placing its link token in the URL", async () => {
        const { controller, runtime, response } = setup();
        const id = "123e4567-e89b-42d3-a456-426614174000";
        runtime.completeByProviderState.mockRejectedValueOnce(linkRequired(id, "https://portal.example/auth/callback"));
        await controller.callback("state", "code", {} as any, response);
        expect(response.cookie).toHaveBeenCalledWith("authPendingLink", id, expect.objectContaining({ httpOnly: true }));
        expect(response.redirect).toHaveBeenCalledWith("https://portal.example/auth/callback?auth_link=required");
        expect(response.redirect.mock.calls[0][0]).not.toContain(id);
    });

    it("publishes only safe Realm methods and enrolls native users through the platform session writer", async () => {
        const { controller, runtime, enrollment, response } = setup();
        const config = await controller.publicConfig("default-client");
        expect(config.data).toMatchObject({ methods: [expect.objectContaining({ connectionKey: "username-password" })] });
        expect(runtime.publicConfig).toHaveBeenCalledWith("default-client", undefined);
        const result = await controller.registerNativePassword("default-client", "username-password", { username: "native-user", password: "secure-password" }, response);
        expect(enrollment.enroll).toHaveBeenCalledWith("default-client", "username-password", { username: "native-user", password: "secure-password" });
        expect(result.data).toEqual({ user: { userId: "u2", nickname: "Native User" } });
        expect(response.cookie).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(result)).not.toContain("platform-access");
    });

    it("rejects sibling-site logout and refresh before changing a central session", async () => {
        const { controller, sessions, response } = setup();
        sessions.siteLoginEnabled.mockReturnValue(true);
        const request = { headers: { "sec-fetch-site": "same-site" }, cookies: { "__Host-mosaic-center": "id" } } as any;
        await expect(controller.logout(request, response)).rejects.toThrow("Primary site");
        await expect(controller.refresh(request, response)).rejects.toThrow("Primary site");
        expect(response.clearCookie).not.toHaveBeenCalled();
        expect(sessions.revokeCenter).not.toHaveBeenCalled();
        request.headers["sec-fetch-site"] = "same-origin";
        await controller.logout(request, response);
        expect(sessions.revokeCenter).toHaveBeenCalledWith("id");
    });

    it("rotates only the platform session Cookie on the Auth session endpoint", async () => {
        const { controller, sessions, response } = setup();
        const result = await controller.refresh({ cookies: { clientRefreshToken: "existing-refresh" } } as any, response);
        expect(sessions.rotateRefreshToken).toHaveBeenCalledWith("existing-refresh");
        expect(result.data).toBeNull();
        expect(JSON.stringify(result)).not.toContain("platform-access");
        expect(response.cookie).toHaveBeenCalledTimes(2);
    });

    it("requires the same verified center and access session on explicit confirmation", async () => {
        const { controller, sessions, response } = setup();
        const request = { query: { verifyCenter: "1" }, cookies: { clientAccessToken: "signed", "__Host-mosaic-center": "private-id" } };
        const center = { sid: "sid-1", realm: "default-client", user: { userId: "u1" } };
        sessions.centerSession = jest.fn();
        for (const result of [null, { ...center, sid: "other" }, { ...center, realm: "other" }, { ...center, user: { userId: "u2" } }]) {
            sessions.centerSession.mockResolvedValueOnce(result);
            expect((await controller.session(request as any, response)).data.authenticated).toBe(false);
        }
        sessions.centerSession.mockResolvedValueOnce(center);
        const verified = await controller.session(request as any, response);
        expect(verified.data.authenticated).toBe(true);
        expect(JSON.stringify(verified)).not.toContain("private-id");
    });

    it("returns verified user, explicit anonymous state and a distinct outage error without sharing cache", async () => {
        const { controller, sessions, response } = setup();
        const anonymous = await controller.session({ cookies: {} } as any, response);
        expect(anonymous.data).toEqual({ authenticated: false, user: null, realmKey: null });
        const signedIn = await controller.session({ cookies: { clientAccessToken: "signed" } } as any, response);
        expect(signedIn.data).toEqual({ authenticated: true, user: { userId: "u1", username: "safe" }, realmKey: "default-client" });
        expect(JSON.stringify(signedIn)).not.toContain("hidden");
        sessions.verifyAccessToken.mockResolvedValueOnce(null);
        expect((await controller.session({ cookies: { clientAccessToken: "revoked" } } as any, response)).data).toMatchObject({ authenticated: false });
        sessions.verifyAccessToken.mockRejectedValueOnce(new Error("state store unavailable"));
        await expect(controller.session({ cookies: { clientAccessToken: "signed" } } as any, response)).rejects.toThrow("temporarily unavailable");
        expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store, max-age=0");
    });

    it("revokes a platform session and clears both cookies even if revocation fails", async () => {
        const { controller, sessions, response } = setup();
        await controller.logout({ cookies: { clientAccessToken: "signed", clientRefreshToken: "refresh" } } as any, response);
        expect(sessions.revoke).toHaveBeenCalledWith("sid-1");
        expect(response.clearCookie).toHaveBeenCalledTimes(2);
        sessions.revoke.mockRejectedValueOnce(new Error("store unavailable"));
        await expect(controller.logout({ cookies: { clientAccessToken: "signed" } } as any, response)).rejects.toThrow("temporarily unavailable");
        expect(response.clearCookie).toHaveBeenCalledTimes(4);
    });
});
