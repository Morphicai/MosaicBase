import { NormalizePortAllocation1733200000000 } from "../../../migrations/1733200000000-NormalizePortAllocation";

function queryRunner(type: "mysql" | "postgres") {
    const query = jest.fn().mockResolvedValue(undefined);
    return {
        query,
        connection: { options: { type } },
    } as any;
}

describe("NormalizePortAllocation1733200000000", () => {
    it("only migrates exact legacy MySQL defaults and is safe to rerun", async () => {
        const runner = queryRunner("mysql");
        const migration = new NormalizePortAllocation1733200000000();

        await migration.up(runner);
        await migration.up(runner);

        expect(runner.query).toHaveBeenCalledTimes(14);
        expect(runner.query).toHaveBeenCalledWith(
            "UPDATE `op_sys_service_registry` SET `base_url` = ? WHERE `key` = ? AND `base_url` = ?",
            ["http://localhost:8104", "order-service", "http://localhost:8091"],
        );
    });

    it("uses PostgreSQL placeholders and restores only new defaults on down", async () => {
        const runner = queryRunner("postgres");
        const migration = new NormalizePortAllocation1733200000000();

        await migration.down(runner);

        expect(runner.query).toHaveBeenCalledWith(
            "UPDATE \"op_sys_service_registry\" SET \"base_url\" = $1 WHERE \"key\" = $2 AND \"base_url\" = $3",
            ["http://localhost:8091", "order-service", "http://localhost:8104"],
        );
        expect(runner.query).toHaveBeenCalledWith(
            "UPDATE \"op_sys_service_registry\" SET \"embed_url\" = $1 WHERE \"key\" = $2 AND \"embed_url\" = $3",
            ["http://localhost:5190", "demo-activity", "http://localhost:8182"],
        );
    });
});
