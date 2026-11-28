import { AuthMode } from "../../enums/auth-mode.enum";
import { AUTH_MODE_KEY } from "../../decorators/auth-mode.decorator";
import { CLIENT_RESOURCE_POLICY_KEY, ClientResourcePolicy } from "../../decorators/client-resource-policy.decorator";
import { UnifiedAuthGuard } from "../unified-auth.guard";

describe("Client resource session policy", () => {
    function setup(policy?: ClientResourcePolicy) {
        const request: any = { cookies: { clientAccessToken: "signed-session" }, headers: {} };
        const session: any = {
            user: { userId: "42", status: "active" }, sid: "sid-42", realm: "realm-a",
            identityDomainId: "1", identityDomainKey: "shared-domain", authMethod: "phone-otp",
            authStrength: 1, audience: "client",
        };
        const reflector: any = { getAllAndOverride: jest.fn((key: string) => {
            if (key === AUTH_MODE_KEY) return AuthMode.CLIENT_USER;
            if (key === CLIENT_RESOURCE_POLICY_KEY) return policy;
            return undefined;
        }) };
        const clientUserService: any = { verifyTokenDetails: jest.fn(async () => session) };
        const guard = new UnifiedAuthGuard(reflector, {} as any, {} as any, {} as any, {} as any, {} as any, clientUserService, {} as any);
        const context: any = {
            switchToHttp: () => ({ getRequest: () => request }),
            getHandler: () => function protectedHandler() {},
            getClass: () => class ProtectedController {},
        };
        return { guard, context, request, session };
    }

    it("fails closed when a C-end route has no resource policy", async () => {
        const { guard, context } = setup();
        await expect(guard.canActivate(context)).rejects.toThrow("policy is missing");
    });

    it("rejects a Realm A phone session for Realm B or a stronger resource", async () => {
        const otherRealm = setup({ realmKeys: ["realm-b"], identityDomainKeys: ["shared-domain"], minimumStrength: 1 });
        await expect(otherRealm.guard.canActivate(otherRealm.context)).rejects.toThrow("does not satisfy");
        const stronger = setup({ realmKeys: ["realm-a"], identityDomainKeys: ["shared-domain"], minimumStrength: 2 });
        await expect(stronger.guard.canActivate(stronger.context)).rejects.toThrow("does not satisfy");
    });

    it("accepts a resource explicitly shared by two Realms in the same Domain", async () => {
        const { guard, context, request } = setup({
            realmKeys: ["realm-a", "realm-b"], identityDomainKeys: ["shared-domain"], minimumStrength: 1,
        });
        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(request.clientUser).toMatchObject({ userId: "42", realm: "realm-a", identityDomainKey: "shared-domain", authStrength: 1 });
    });

    it("allows a current-account endpoint to explicitly accept any verified Realm and Domain", async () => {
        const { guard, context, session } = setup({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 });
        session.realm = "custom-project";
        session.identityDomainKey = "custom-users";
        await expect(guard.canActivate(context)).resolves.toBe(true);
    });
});
