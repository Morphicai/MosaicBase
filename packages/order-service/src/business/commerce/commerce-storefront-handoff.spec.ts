import { ConfigService } from "@nestjs/config";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connection, createConnection } from "typeorm";
import { commerceMigrations } from "../../database.config";
import { CommerceAccess } from "./commerce.access";
import type { CommerceRequest } from "./commerce.access";
import { CommerceDatabase } from "./commerce.database";
import { CommerceAppRecord, CommercePayment, CommerceStorefrontHandoff, commerceEntities } from "./commerce.entity";
import { CommerceOrderService } from "./commerce-order.service";
import { CommercePaymentService } from "./commerce-payment.service";

describe("Commerce storefront handoff write fence", () => {
    const origin = "https://mosaic.example.test";
    const path = "/shop";
    const appKey = "demo";
    const buyer = { realmKey: "primary", userId: "buyer" };
    const admin = { user: { id: "operator", perms: ["order-service:application:write"] } } as CommerceRequest;
    let directory: string;
    let connection: Connection;
    let db: CommerceDatabase;
    let access: CommerceAccess;

    async function open() {
        connection = await createConnection({
            type: "better-sqlite3", database: join(directory, "commerce.sqlite"),
            entities: commerceEntities, migrations: commerceMigrations, migrationsRun: true, synchronize: false,
        });
        db = new CommerceDatabase(connection);
        access = new CommerceAccess(new ConfigService(), db);
    }

    beforeEach(async () => {
        directory = mkdtempSync(join(tmpdir(), "commerce-handoff-fence-"));
        await open();
        await db.transaction(manager => manager.insert(CommerceAppRecord, {
            appKey, realmKey: buyer.realmKey, publicOrigin: origin, shopPath: path, shopScope: "shop",
            adminIds: ["operator"], serviceKeys: [], locales: ["en"], defaultLocale: "en", currencies: ["USD"],
            defaultCurrency: "USD", salesEnabled: true, revision: 1,
        }));
    });

    afterEach(async () => {
        if (connection?.isConnected) await connection.close();
        rmSync(directory, { recursive: true, force: true });
    });

    it("rechecks authority and data after a payment reservation enters the write transaction", async () => {
        const preview = await access.previewStorefrontHandoff(origin, path, admin);
        expect(preview).toMatchObject({ complete: true, blockers: [] });
        if (!preview.complete) throw new Error("Expected a complete storefront inventory");
        await expect(access.prepareStorefrontHandoff(origin, path, preview.inventoryFingerprint, {
            user: { id: "operator", perms: ["order-service:order:read"] },
        } as CommerceRequest)).rejects.toThrow("write permission");

        let releaseWriter!: () => void;
        const allowWriter = new Promise<void>(resolve => { releaseWriter = resolve; });
        let writerStarted!: () => void;
        const writerLocked = new Promise<void>(resolve => { writerStarted = resolve; });
        const writer = db.storefrontWrite(async manager => {
            writerStarted();
            await allowWriter;
            await manager.insert(CommercePayment, {
                paymentId: "original-attempt", orderNo: "original-order", appKey, source: "first", attempt: 1,
                slot: 1, providerCode: "mock", mode: "mock", amountMinor: 100, currency: "USD", status: "pending",
                externalRef: null, externalAttemptId: null,
            });
        });
        await writerLocked;
        const preparing = expect(access.prepareStorefrontHandoff(origin, path, preview.inventoryFingerprint, admin))
            .rejects.toThrow("REQUIRES_NEW_PREVIEW");
        releaseWriter();
        await writer;
        await preparing;
        expect(await access.previewStorefrontHandoff(origin, path, admin)).toMatchObject({
            complete: true, counts: { pendingPayments: 1 }, blockers: ["pendingPayments"],
        });
        expect(await db.read(manager => manager.findOneOrFail(CommerceStorefrontHandoff, { id: 1 })))
            .toMatchObject({ revision: 0, operation: null });
    });

    it("blocks new purchases and payment reservations after restart while retaining the original app configuration", async () => {
        const preview = await access.previewStorefrontHandoff(origin, path, admin);
        if (!preview.complete) throw new Error("Expected a complete storefront inventory");
        const prepared = await access.prepareStorefrontHandoff(origin, path, preview.inventoryFingerprint, admin);
        await connection.close();
        await open();

        expect(await db.read(manager => manager.findOneOrFail(CommerceStorefrontHandoff, { id: 1 })))
            .toMatchObject({ revision: 1, operation: prepared });
        const orders = new CommerceOrderService(db, null!, access);
        const payments = new CommercePaymentService(db, null!, null!, orders, null!, null!);
        await expect(orders.create(appKey, buyer, { requestId: "request", quoteId: "quote" })).rejects.toThrow("HANDOFF_ACTIVE");
        await expect(payments.pay(appKey, "order", buyer)).rejects.toThrow("HANDOFF_ACTIVE");
        await expect(access.application(appKey)).resolves.toMatchObject({ shopPath: path, salesEnabled: true });
        await expect(access.prepareStorefrontHandoff(origin, path, preview.inventoryFingerprint, admin)).rejects.toThrow("HANDOFF_ACTIVE");
    });
});
