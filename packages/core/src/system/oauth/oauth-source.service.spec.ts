import { OAuthSourceService } from "./oauth-source.service";
import { AdminAuthIdentityStatus } from "../client-auth/entities/admin-auth-identity.entity";

const snapshot = {
    connectionId: "c1", connectionSessionVersion: 2, realmId: "r1", bindingSessionVersion: 3,
    integrationSessionVersion: 4, adminIdentityId: "identity-1",
};

describe("OAuthSourceService", () => {
    function fixture() {
        const connection = { connectionId: "c1", enabled: true, archivedAt: null, sessionVersion: 2, integrationId: "i1" };
        const binding = { realmId: "r1", connectionId: "c1", enabled: true, sessionVersion: 3 };
        const integration = { integrationId: "i1", sessionVersion: 4 };
        const identity = { adminIdentityId: "identity-1", userId: "u1", status: AdminAuthIdentityStatus.LINKED };
        const service = new OAuthSourceService(
            { findOne: async () => connection } as any,
            { findOne: async () => binding } as any,
            { findOne: async () => integration } as any,
            { findOne: async () => identity } as any,
        );
        return { service, connection, binding, integration, identity };
    }

    it("accepts only the current enabled source and linked identity", async () => {
        const { service } = fixture();
        await expect(service.isCurrent(snapshot, "u1")).resolves.toBe(true);
    });

    it("rejects disabled, archived or epoch-stale sources", async () => {
        for (const mutate of [
            (fx: any) => { fx.connection.enabled = false; },
            (fx: any) => { fx.connection.archivedAt = new Date(); },
            (fx: any) => { fx.connection.sessionVersion++; },
            (fx: any) => { fx.binding.enabled = false; },
            (fx: any) => { fx.binding.sessionVersion++; },
            (fx: any) => { fx.integration.sessionVersion++; },
        ]) {
            const fx = fixture();
            mutate(fx);
            await expect(fx.service.isCurrent(snapshot, "u1")).resolves.toBe(false);
        }
    });

    it("rejects revoked, mismatched or foreign identities", async () => {
        for (const status of [AdminAuthIdentityStatus.REVOKED, AdminAuthIdentityStatus.PENDING]) {
            const fx = fixture();
            fx.identity.status = status;
            await expect(fx.service.isCurrent(snapshot, "u1")).resolves.toBe(false);
        }
        const fx = fixture();
        await expect(fx.service.isCurrent(snapshot, "another-user")).resolves.toBe(false);
    });
});
