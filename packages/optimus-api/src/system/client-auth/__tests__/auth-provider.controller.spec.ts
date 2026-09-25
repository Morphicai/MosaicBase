import { AuthProviderController } from "../auth-provider.controller";

describe("AuthProviderController", () => {
    function setup() {
        const runtime: any = {
            begin: jest.fn(async () => ({ transactionId: "tx-1", expiresAt: new Date("2030-01-01"), kind: "credential-request" })),
            methods: jest.fn(async () => [{ connectionKey: "username-password", provider: "username-password", interaction: "credential-request" }]),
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
        };
        const enrollment: any = { enroll: jest.fn(async () => ({ user: { userId: "u2", nickname: "Native User" }, tokens: { accessToken: "platform-access", refreshToken: "platform-refresh", expiresIn: 60, sessionId: "sid-2" } })) };
        const sessions: any = { rotateRefreshToken: jest.fn(async () => ({ accessToken: "platform-access", refreshToken: "platform-refresh", expiresIn: 60, sessionId: "sid-3" })) };
        const controller = new AuthProviderController(runtime, enrollment, sessions, { get: jest.fn(() => undefined) } as any);
        const response: any = { cookie: jest.fn(), redirect: jest.fn() };
        return { controller, runtime, enrollment, sessions, response };
    }

    it("only accepts bounded realm/transaction inputs and never returns tokens", async () => {
        const { controller, runtime, response } = setup();
        const started = await controller.begin("shop", { connectionKey: "supabase-main" });
        expect(started.data).toEqual(expect.objectContaining({ transactionId: "tx-1" }));
        expect(runtime.begin).toHaveBeenCalledWith("shop", "supabase-main");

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
        expect(runtime.completeByProviderState).toHaveBeenCalledWith("provider-state", { state: "provider-state", code: "authorization-code" });
        expect(response.redirect).toHaveBeenCalledWith("/after-login");
        expect(response.cookie).toHaveBeenCalledTimes(2);
    });

    it("publishes only safe Realm methods and enrolls native users through the platform session writer", async () => {
        const { controller, runtime, enrollment, response } = setup();
        const methods = await controller.methods("default-client");
        expect(methods.data).toEqual([expect.objectContaining({ connectionKey: "username-password" })]);
        expect(runtime.methods).toHaveBeenCalledWith("default-client");
        const result = await controller.registerNativePassword("default-client", "username-password", { username: "native-user", password: "secure-password" }, response);
        expect(enrollment.enroll).toHaveBeenCalledWith("default-client", "username-password", { username: "native-user", password: "secure-password" });
        expect(result.data).toEqual({ user: { userId: "u2", nickname: "Native User" } });
        expect(response.cookie).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(result)).not.toContain("platform-access");
    });

    it("rotates only the platform session Cookie on the Auth session endpoint", async () => {
        const { controller, sessions, response } = setup();
        const result = await controller.refresh({ cookies: { clientRefreshToken: "existing-refresh" } } as any, response);
        expect(sessions.rotateRefreshToken).toHaveBeenCalledWith("existing-refresh");
        expect(result.data).toBeNull();
        expect(JSON.stringify(result)).not.toContain("platform-access");
        expect(response.cookie).toHaveBeenCalledTimes(2);
    });
});
