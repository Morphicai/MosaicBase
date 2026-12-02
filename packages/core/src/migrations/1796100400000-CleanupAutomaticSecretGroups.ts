import { MigrationInterface, QueryRunner } from "typeorm";
import { deleteBy, selectAll } from "./schema/portable-data";

/** 删除重命名后遗留的空自动分组，避免 UUID 分组继续出现在密钥清单中。 */
export class CleanupAutomaticSecretGroups1796100400000 implements MigrationInterface {
    name = "CleanupAutomaticSecretGroups1796100400000";

    async up(runner: QueryRunner): Promise<void> {
        const groups = await selectAll(runner, "op_secret_group");
        const secrets = await selectAll(runner, "op_secret");
        const used = new Set(secrets.map(secret => String(secret.group_id)));
        for (const group of groups) {
            if (/^message-(connection|hook)-[a-f0-9-]{36}$/.test(group.name) && !used.has(String(group.group_id))) {
                await deleteBy(runner, "op_secret_group", "group_id", group.group_id);
            }
        }
    }

    async down(_runner: QueryRunner): Promise<void> {
        // 空分组无需恢复；它们没有密钥或业务配置。
    }
}
