import { Test, TestingModule } from "@nestjs/testing";
import { TypeOrmModule } from "@nestjs/typeorm";
import { OAuthAdapter } from "./oauth.adapter";
import { OAuthGrantEntity, OAuthModelEntity, OAuthQuotaEntity } from "./oauth.entity";

describe("OAuthAdapter", () => {
    let adapter: OAuthAdapter;

    beforeAll(async () => {
        const module: TestingModule = await Test.createTestingModule({
            imports: [
                TypeOrmModule.forRoot({
                    type: "better-sqlite3",
                    database: ":memory:",
                    entities: [OAuthModelEntity, OAuthGrantEntity, OAuthQuotaEntity],
                    synchronize: true,
                }),
                TypeOrmModule.forFeature([OAuthModelEntity, OAuthGrantEntity, OAuthQuotaEntity]),
            ],
            providers: [OAuthAdapter],
        }).compile();
        adapter = module.get(OAuthAdapter);
    });

    it("persists and finds protocol models by id, uid and userCode", async () => {
        const model = adapter.forModel("Interaction");
        await model.upsert("interaction-1", { uid: "uid-1", userCode: "user-code-1", accountId: "1" } as any, 60);
        expect(await model.find("interaction-1")).toMatchObject({ accountId: "1" });
        expect(await model.findByUid("uid-1")).toMatchObject({ uid: "uid-1" });
        expect(await model.findByUserCode("user-code-1")).toMatchObject({ userCode: "user-code-1" });
        await model.destroy("interaction-1");
        expect(await model.find("interaction-1")).toBeUndefined();
    });

    it("atomically consumes a model and rejects a second consumption", async () => {
        const model = adapter.forModel("AuthorizationCode");
        await model.upsert("code-1", { clientId: "client-1" } as any, 60);
        await model.consume("code-1");
        expect(((await model.find("code-1")) as any)?.consumed).toEqual(expect.any(Number));
        await expect(model.consume("code-1")).rejects.toThrow("invalid_grant");
    });

    it("revokes the whole grant when atomic consumption loses a race", async () => {
        const model = adapter.forModel("RefreshToken");
        await adapter.createGrantState({ grantId: "grant-race", clientId: "client-1", userId: "1", credentialVersion: 0, scopes: [] });
        await model.upsert("refresh-race", { grantId: "grant-race" } as any, 60);
        await model.consume("refresh-race");
        await expect(model.consume("refresh-race")).rejects.toThrow("invalid_grant");
        expect((await adapter.grantState("grant-race"))?.revoked).toBe(true);
        expect(await model.find("refresh-race")).toBeUndefined();
    });

    it("does not return expired protocol models", async () => {
        const model = adapter.forModel("AccessToken");
        await model.upsert("expired", { exp: Math.floor(Date.now() / 1000) - 1 } as any);
        expect(await model.find("expired")).toBeUndefined();
    });

    it("uses insert-if-absent for ReplayDetection", async () => {
        const model = adapter.forModel("ReplayDetection");
        await model.upsert("replay-1", { iss: "issuer" } as any, 60);
        await expect(model.upsert("replay-1", { iss: "issuer" } as any, 60)).rejects.toThrow();
    });

    it("revokes protocol artifacts and application grant state together", async () => {
        const model = adapter.forModel("RefreshToken");
        await adapter.createGrantState({ grantId: "grant-1", clientId: "client-1", userId: "1", credentialVersion: 0, scopes: ["platform:content:read"] });
        await model.upsert("refresh-1", { grantId: "grant-1" } as any, 60);
        await model.revokeByGrantId("grant-1");
        expect(await model.find("refresh-1")).toBeUndefined();
        expect((await adapter.grantState("grant-1"))?.revoked).toBe(true);
    });

    it("revokes source and client grants with their current ownership", async () => {
        const source = JSON.stringify({ connectionId: "c1", realmId: "r1", adminIdentityId: "identity-1", connectionSessionVersion: 1, bindingSessionVersion: 1, integrationSessionVersion: 1 });
        await adapter.createGrantState({ grantId: "source-grant", clientId: "client-source", userId: "1", credentialVersion: 0, scopes: [], sourceEpoch: source });
        await adapter.revokeSourceGrants({ connectionId: "c1", realmId: "r1" });
        expect((await adapter.grantState("source-grant"))?.revoked).toBe(true);

        const clients = adapter.forModel("Client");
        await clients.upsert("client-source", { client_id: "client-source" } as any);
        await adapter.revokeClient("client-source");
        expect(await clients.find("client-source")).toBeUndefined();
    });

    it("enforces the DCR quota atomically under concurrent reservations", async () => {
        await (adapter as any).quotas.save({ id: "clients", clientCount: 995 });
        const results = await Promise.all(Array.from({ length: 20 }, () => adapter.reserveClient()));
        expect(results.filter(Boolean)).toHaveLength(5);
        expect(results.filter(result => !result)).toHaveLength(15);
        await adapter.releaseClientReservation();
        expect(await adapter.reserveClient()).toBe(true);
    });

    it("cleans expired rows without deleting live rows", async () => {
        const model = adapter.forModel("Session");
        await model.upsert("expired-session", { exp: 1 } as any);
        await model.upsert("live-session", {} as any, 60);
        expect(await adapter.cleanupExpired()).toBeGreaterThan(0);
        expect(await model.find("live-session")).toBeDefined();
    });

    it("cleans expired application grants while retaining live grants", async () => {
        const now = Date.now();
        await adapter.createGrantState({ grantId: "expired-grant", clientId: "client-1", userId: "1", credentialVersion: 0, scopes: [] });
        await adapter.createGrantState({ grantId: "live-grant", clientId: "client-1", userId: "1", credentialVersion: 0, scopes: [] });
        await (adapter as any).grants.update({ grantId: "expired-grant" }, { expiresAt: now - 1 });
        expect(await adapter.cleanupExpiredGrants()).toBe(1);
        expect(await adapter.grantState("expired-grant")).toBeFalsy();
        expect(await adapter.grantState("live-grant")).not.toBeNull();
    });
});
