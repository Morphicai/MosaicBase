import { createConnection, getMetadataArgsStorage, type QueryRunner } from "typeorm";
import { ExtendServiceRegistryPermCode1799000000000 } from "../1799000000000-ExtendServiceRegistryPermCode";
import { ServiceRegistryEntity } from "../../system/service-ops/service-registry.entity";

describe("ExtendServiceRegistryPermCode1799000000000", () => {
    it("widens perm_code to 255 idempotently on sqlite while preserving rows", async () => {
        const connection = await createConnection({
            name: "extend-service-registry-perm-code",
            type: "better-sqlite3",
            database: ":memory:",
        });
        try {
            await connection.query(
                "CREATE TABLE op_sys_service_registry (id INTEGER PRIMARY KEY, key VARCHAR(50) NOT NULL, perm_code VARCHAR(50) NULL)",
            );
            await connection.query(
                "INSERT INTO op_sys_service_registry (id, key, perm_code) VALUES (1, 'plain', NULL), (2, 'orders', 'order-service:order:read')",
            );
            const runner = connection.createQueryRunner();
            const migration = new ExtendServiceRegistryPermCode1799000000000();
            try {
                await migration.up(runner);
                await migration.up(runner);
                const table = await runner.getTable("op_sys_service_registry");
                expect(table?.findColumnByName("perm_code")?.length).toBe("255");
                const deployedPermCode = `deploy-${"a".repeat(40)}:notes:read`;
                const maxPermCode = `${"a".repeat(50)}:${"b".repeat(50)}:${"c".repeat(50)}`;
                await connection.query(
                    "INSERT INTO op_sys_service_registry (id, key, perm_code) VALUES (3, 'deployed-notes', ?), (4, 'max-perm', ?)",
                    [deployedPermCode, maxPermCode],
                );
                expect(await connection.query("SELECT id, key, perm_code FROM op_sys_service_registry ORDER BY id")).toEqual([
                    { id: 1, key: "plain", perm_code: null },
                    { id: 2, key: "orders", perm_code: "order-service:order:read" },
                    { id: 3, key: "deployed-notes", perm_code: deployedPermCode },
                    { id: 4, key: "max-perm", perm_code: maxPermCode },
                ]);
                await expect(migration.down()).rejects.toThrow(/truncate/i);
            } finally {
                await runner.release();
            }
        } finally {
            await connection.close();
        }
    });

    it("alters perm_code in place on postgres only when narrower than 255", async () => {
        const migration = new ExtendServiceRegistryPermCode1799000000000();
        const narrowQuery = jest.fn().mockResolvedValue(undefined);
        const narrowRunner = {
            connection: { options: { type: "postgres" } },
            getTable: jest.fn().mockResolvedValue({
                findColumnByName: jest.fn().mockReturnValue({ length: "50" }),
            }),
            query: narrowQuery,
        } as unknown as QueryRunner;
        await migration.up(narrowRunner);
        expect(narrowQuery).toHaveBeenCalledWith(
            'ALTER TABLE "op_sys_service_registry" ALTER COLUMN "perm_code" TYPE varchar(255)',
        );

        const wideQuery = jest.fn().mockResolvedValue(undefined);
        const wideRunner = {
            connection: { options: { type: "postgres" } },
            getTable: jest.fn().mockResolvedValue({
                findColumnByName: jest.fn().mockReturnValue({ length: "255" }),
            }),
            query: wideQuery,
        } as unknown as QueryRunner;
        await migration.up(wideRunner);
        expect(wideQuery).not.toHaveBeenCalled();
    });

    it("aligns ServiceRegistryEntity permCode column metadata length to 255", () => {
        const column = getMetadataArgsStorage().columns.find(
            (item) => item.target === ServiceRegistryEntity && item.propertyName === "permCode",
        );
        expect(column?.options.length).toBe(255);
    });
});
