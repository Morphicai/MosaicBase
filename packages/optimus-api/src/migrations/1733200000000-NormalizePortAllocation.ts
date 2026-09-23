import { MigrationInterface, QueryRunner } from "typeorm";

const BASE_URL_UPDATES = [
    ["agent-service", "http://localhost:8087", "http://localhost:8088"],
    ["partner-service", "http://localhost:8089", "http://localhost:8100"],
    ["marketing-service", "http://localhost:8090", "http://localhost:8102"],
    ["order-service", "http://localhost:8091", "http://localhost:8104"],
    ["zone-activity", "http://localhost:8088", "http://localhost:8180"],
    ["demo-activity", "http://localhost:5190", "http://localhost:8182"],
] as const;

const EMBED_URL_UPDATES = [["demo-activity", "http://localhost:5190", "http://localhost:8182"]] as const;

/**
 * 将已有服务目录的内部 base_url（及 demo 的 embed_url）迁移到双端口槽位。
 *
 * 只更新精确的旧默认值，避免覆盖部署者用环境变量或管理界面显式配置的地址；
 * 因此重复执行不会产生额外改动，down 也只回退本 migration 写入的新默认值。
 */
export class NormalizePortAllocation1733200000000 implements MigrationInterface {
    name = "NormalizePortAllocation1733200000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await this.migrate(queryRunner, false);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await this.migrate(queryRunner, true);
    }

    private async migrate(queryRunner: QueryRunner, reverse: boolean): Promise<void> {
        const type = String(queryRunner.connection.options.type);
        const quote = (identifier: string) => (type === "postgres" ? `"${identifier}"` : `\`${identifier}\``);
        const placeholder = (index: number) => (type === "postgres" ? `$${index}` : "?");
        const table = quote("op_sys_service_registry");
        const key = quote("key");
        const migrateColumn = async (column: "base_url" | "embed_url", updates: readonly (readonly [string, string, string])[]) => {
            const urlColumn = quote(column);
            for (const [serviceKey, oldUrl, newUrl] of updates) {
                const from = reverse ? newUrl : oldUrl;
                const to = reverse ? oldUrl : newUrl;
                await queryRunner.query(
                    `UPDATE ${table} SET ${urlColumn} = ${placeholder(1)} WHERE ${key} = ${placeholder(2)} AND ${urlColumn} = ${placeholder(3)}`,
                    [to, serviceKey, from],
                );
            }
        };

        await migrateColumn("base_url", BASE_URL_UPDATES);
        await migrateColumn("embed_url", EMBED_URL_UPDATES);
    }
}
