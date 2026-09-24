import { AuthProviderController } from "../auth-provider.controller";

describe("AuthProviderController", () => {
    function setup() {
        const runtime: any = {
            begin: jest.fn(async () => ({ transactionId: "tx-1", expiresAt: new Date("2030-01-01"), kind: "credential-request" })),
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
        const controller = new AuthProviderController(runtime, { get: jest.fn(() => undefined) } as any);
        const response: any = { cookie: jest.fn(), redirect: jest.fn() };
        return { controller, runtime, response };
    }

    it("only accepts bounded realm/transaction inputs and never returns tokens", async () => {
        const { controller, runtime, response } = setup();
        const started = await controller.begin("shop", { connectionKey: "supabase-main" });
        expect(started.data).toEqual(expect.objectContaining({ transactionId: "tx-1" }));
        expect(runtime.begin).toHaveBeenCalledWith("shop", "supabase-main");

        const completed = await controller.complete("tx-1", { accessToken: "external-token" }, response);
        expect(completed.data).toEqual({ user: { userId: "u1", username: "external-user" } });
        expect(JSON.stringify(completed)).not.toContain("platform-access");
        expect(JSON.stringify(completed)).not.toContain("external-token");
        expect(response.cookie).toHaveBeenCalledTimes(2);
    });

    it("uses the fixed OIDC callback state and trusted runtime redirect", async () => {
        const { controller, runtime, response } = setup();
        await controller.callback("provider-state", "authorization-code", {} as any, response);
        expect(runtime.completeByProviderState).toHaveBeenCalledWith("provider-state", { state: "provider-state", code: "authorization-code" });
        expect(response.redirect).toHaveBeenCalledWith("/after-login");
        expect(response.cookie).toHaveBeenCalledTimes(2);
    });
});
