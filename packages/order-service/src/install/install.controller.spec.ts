import type { EntityManager } from "typeorm";
import type { CommerceDatabase } from "../business/commerce/commerce.database";
import { ServiceInstallEntity } from "./entities/service-install.entity";
import { InstallController } from "./install.controller";

describe("InstallController", () => {
    let controller: InstallController;
    let insert: jest.Mock;

    beforeEach(() => {
        insert = jest.fn();
        const database = { transaction: (work: (manager: EntityManager) => unknown) =>
            work({ insert } as unknown as EntityManager) } as CommerceDatabase;
        controller = new InstallController(database);
    });

    it("records an install receipt inside a transaction", async () => {
        await expect(controller.install()).resolves.toEqual({ ok: true });
        expect(insert).toHaveBeenCalledWith(ServiceInstallEntity, { key: "order-service", installVersion: 1 });
    });

    it.each(["SQLITE_CONSTRAINT_PRIMARYKEY", "SQLITE_CONSTRAINT_UNIQUE", "ER_DUP_ENTRY", "23505"])
        ("treats a duplicate receipt (%s) as a successful install", async code => {
            insert.mockRejectedValue({ code });
            await expect(controller.install()).resolves.toEqual({ ok: true });
        });

    it.each([{ code: "ECONNREFUSED" }, new Error("unexpected")])("propagates other storage errors", async error => {
        insert.mockRejectedValue(error);
        await expect(controller.install()).rejects.toBe(error);
    });
});
