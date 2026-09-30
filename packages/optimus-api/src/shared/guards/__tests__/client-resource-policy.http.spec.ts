import { Controller, Get, INestApplication } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { ClientUserAuth } from "../../decorators/auth-mode.decorator";
import { RequireClientResource } from "../../decorators/client-resource-policy.decorator";
import { UnifiedAuthGuard } from "../unified-auth.guard";

@Controller("policy-fixture")
class PolicyFixtureController {
    @Get("realm-b")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["realm-b"], identityDomainKeys: ["shared-domain"], minimumStrength: 1 })
    realmB() { return { allowed: true }; }

    @Get("shared")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["realm-a", "realm-b"], identityDomainKeys: ["shared-domain"], minimumStrength: 1 })
    shared() { return { allowed: true }; }

    @Get("strong")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["realm-a"], identityDomainKeys: ["shared-domain"], minimumStrength: 2 })
    strong() { return { allowed: true }; }
}

describe("C-end resource policy over HTTP", () => {
    let app: INestApplication;

    beforeAll(async () => {
        const module = await Test.createTestingModule({ controllers: [PolicyFixtureController] }).compile();
        app = module.createNestApplication();
        const clientUserService: any = { verifyTokenDetails: async () => ({
            user: { userId: "42", status: "active" }, sid: "sid-42", realm: "realm-a",
            identityDomainId: "1", identityDomainKey: "shared-domain", authMethod: "phone-otp",
            authStrength: 1, audience: "client",
        }) };
        app.useGlobalGuards(new UnifiedAuthGuard(
            new Reflector(), {} as any, {} as any, {} as any, {} as any, {} as any,
            clientUserService, {} as any,
        ));
        await app.init();
    });

    afterAll(async () => { await app?.close(); });

    it("blocks another Realm and stronger resource while allowing an explicit shared resource", async () => {
        const server = app.getHttpServer();
        await request(server).get("/policy-fixture/realm-b").set("Authorization", "Bearer signed-session").expect(403);
        await request(server).get("/policy-fixture/strong").set("Authorization", "Bearer signed-session").expect(403);
        await request(server).get("/policy-fixture/shared").set("Authorization", "Bearer signed-session").expect(200, { allowed: true });
    });
});
