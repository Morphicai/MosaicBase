import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { CommerceStorefrontHandoffReceipt } from "../commerce-storefront-handoff.entity";
import { CommerceStorefrontHandoffService } from "../commerce-storefront-handoff.service";
import { PortalDomainRevision } from "../portal-domain.entity";
import { PortalDomainService } from "../portal-domain.service";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { ServiceRegistryService } from "../service-registry.service";

jest.mock("../../../shared/libs/log4js/log4j.util", () => ({ Logger: { log: jest.fn(), error: jest.fn() } }));

describe("Commerce storefront handoff routing receipts", () => {
    const env = process.env.MOSAIC_PORTAL_PUBLIC_URL;
    const origin = "https://shop-main.mosaic.test";
    const destination = "https://shop-mapped.mosaic.test";
    const plan = { action: "move", zoneKey: "sample-store", origin, path: "/shop" };
    const actor = "operator";
    const mapped = {
        origin: destination, capabilities: ["site"],
        defaultApp: { kind: "page", path: "/", zoneKey: plan.zoneKey, preferred: true },
        mounts: [],
    };
    let db: Connection, handoff: CommerceStorefrontHandoffService, registry: ServiceRegistryService, domains: PortalDomainService;

    beforeEach(async () => {
        process.env.MOSAIC_PORTAL_PUBLIC_URL = origin;
        db = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: true,
            entities: [ServiceRegistryEntity, PortalDomainRevision, CommerceStorefrontHandoffReceipt],
        });
        const repo = db.getRepository(ServiceRegistryEntity);
        registry = new ServiceRegistryService(repo, {} as any);
        domains = new PortalDomainService(db.getRepository(PortalDomainRevision), registry);
        handoff = new CommerceStorefrontHandoffService(db.getRepository(CommerceStorefrontHandoffReceipt), registry, domains);
        const baseUrl = "http://order-service:8085";
        await repo.save([
            { key: "order-service", name: "Order Service", baseUrl, entryType: "embed", grants: ["auth:introspect"] },
            { key: plan.zoneKey, scope: "sample-store", name: "Storefront", baseUrl, entryType: "zone", grants: [],
                enabled: true, pathPattern: "/shop/*", gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } } },
            { key: "different-app", name: "Different app", baseUrl: "http://different-app:8085",
                entryType: "zone", pathPattern: "/elsewhere/*", enabled: true },
        ]);
        await domains.publish({ expectedVersion: 0, configuration: mapped }, actor);
    });

    afterEach(async () => {
        if (db?.isConnected) await db.close();
        if (env === undefined) delete process.env.MOSAIC_PORTAL_PUBLIC_URL;
        else process.env.MOSAIC_PORTAL_PUBLIC_URL = env;
    });

    it("moves an unnamed storefront in place, installs explicit assets, and replays a single receipt", async () => {
        const before = await registry.getRawByKey(plan.zoneKey);
        const preview = await handoff.preview(plan);
        expect(preview.blockers).toEqual([]);
        expect(preview.assetMountsToAdd).toEqual([{ path: "/assets", zoneKey: "commerce-assets-" + before!.id }]);
        const operation = { ...plan, operationId: randomUUID(), coreFingerprint: preview.coreFingerprint };
        const moved = await handoff.execute(operation, actor);
        expect(moved).toMatchObject({ status: "committed", current: false, verificationFingerprint: null });
        expect(await handoff.cancel(operation, actor)).toEqual(moved);
        expect(await handoff.execute(operation, actor)).toEqual(moved);
        expect(await registry.getRawByKey(plan.zoneKey)).toMatchObject({
            id: before!.id, scope: before!.scope, portalVisibility: "mapped-only",
            configurationRevision: before!.configurationRevision + 1, pathPattern: "/_apps/order-service/sample-store/*",
        });
        const [active] = await domains.history(destination);
        expect(active.version).toBe(2);
        expect(active.configuration.mounts).toMatchObject([{ path: "/assets", kind: "asset", zoneKey: "commerce-assets-" + before!.id }]);
        expect(await registry.matchZonePage("/shop/orders")).toBeNull();

        const restore = { ...plan, action: "restore", restoreOperationId: operation.operationId };
        const restoration = await handoff.preview(restore);
        const restoreOperation = { ...restore, operationId: randomUUID(), coreFingerprint: restoration.coreFingerprint };
        expect(restoration.blockers).toEqual([]);
        expect(await handoff.execute(restoreOperation, actor)).toMatchObject({ status: "committed", current: true });
        expect(await registry.matchZonePage("/shop/orders")).toMatchObject({ key: plan.zoneKey, scope: before!.scope });
        expect(await handoff.execute(operation, actor)).toMatchObject({ status: "committed", current: false, verificationFingerprint: null });

        const rows = db.getRepository(ServiceRegistryEntity);
        const order = await registry.getRawByKey("order-service");
        await rows.update({ key: "order-service" }, { configurationRevision: order!.configurationRevision + 1, name: "Updated display name" });
        const drift = await handoff.execute(restoreOperation, actor);
        expect(drift).toMatchObject({ current: false, verificationFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
        expect(await handoff.confirm({ ...restoreOperation, verificationFingerprint: drift.verificationFingerprint }))
            .toMatchObject({ current: true });
        await rows.update({ key: "order-service" }, { baseUrl: "http://changed-order-service:8085" });
        expect(await handoff.execute(restoreOperation, actor)).toMatchObject({ current: false, verificationFingerprint: null });
        await rows.update({ key: "order-service" }, { baseUrl: order!.baseUrl });
        const nextMove = await handoff.preview(plan);
        await handoff.execute({ ...plan, operationId: randomUUID(), coreFingerprint: nextMove.coreFingerprint }, actor);
        expect((await handoff.preview(restore)).blockers).toContain("COMMERCE_HANDOFF_RESTORE_SOURCE_CHANGED");
        expect(await handoff.execute(restoreOperation, actor)).toMatchObject({ current: false, verificationFingerprint: null });
    });

    it("fences late execute against cancellation and refuses stale domain revisions", async () => {
        const preview = await handoff.preview(plan);
        const operation = { ...plan, operationId: randomUUID(), coreFingerprint: preview.coreFingerprint };
        await domains.publish({ expectedVersion: 1, configuration: mapped }, actor);
        await expect(handoff.execute(operation, actor)).rejects.toThrow("COMMERCE_HANDOFF_CORE_REQUIRES_NEW_PREVIEW");
        expect(await handoff.cancel(operation, actor)).toMatchObject({ status: "cancelled", current: true });
        expect(await handoff.execute(operation, actor)).toMatchObject({ status: "cancelled", current: true });
        await expect(handoff.execute({ ...operation, coreFingerprint: "f".repeat(64) }, actor))
            .rejects.toThrow("COMMERCE_HANDOFF_OPERATION_MISMATCH");
        expect(await registry.matchZonePage("/shop/orders")).toMatchObject({ key: plan.zoneKey });
    });

    it("blocks a destination owning a precise order deep link and protects a disabled primary reservation", async () => {
        const shadow = "/orders/" + randomUUID();
        await domains.publish({ expectedVersion: 1, configuration: { ...mapped,
            mounts: [{ kind: "page", path: shadow, exact: true, zoneKey: "different-app" }],
        } }, actor);
        expect((await handoff.preview(plan)).blockers).toContain("COMMERCE_HANDOFF_DOMAIN_PATH_OWNED: " + destination + "/");
        await domains.publish({ expectedVersion: 2, configuration: mapped }, actor);
        const preview = await handoff.preview(plan);
        const operation = { ...plan, operationId: randomUUID(), coreFingerprint: preview.coreFingerprint };
        await handoff.execute(operation, actor);
        const repo = db.getRepository(ServiceRegistryEntity);
        await repo.update({ key: "different-app" }, { pathPattern: "/shop" + shadow, enabled: false });
        const restore = await handoff.preview({ ...plan, action: "restore", restoreOperationId: operation.operationId });
        expect(restore.blockers).toContain("PRIMARY_PATH_ALREADY_OWNED: different-app");
    });
});
