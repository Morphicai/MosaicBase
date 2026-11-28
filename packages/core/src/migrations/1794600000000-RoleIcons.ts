import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const TABLE = "op_sys_role";
const ICON = "icon";
// Match the original ID and label together. Custom or renamed roles keep the initial fallback.
const starterIcons = [
    [1, "Administrator", "shield-check"],
    [2, "Content editor", "file-pen-line"],
    [3, "Read-only reviewer", "eye"],
    [3, "Member", "user-round"],
    [4, "Operations", "server-cog"],
    [5, "Developer", "code-xml"],
    [6, "Product manager", "compass"],
    [7, "Growth marketer", "megaphone"],
] as const;

export class RoleIcons1794600000000 implements MigrationInterface {
    name = "RoleIcons1794600000000";

    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, TABLE, new TableColumn({ name: ICON, type: "varchar", length: "32", isNullable: true }));
        const q = (name: string) => runner.connection.driver.escape(name);
        const param = (index: number) => runner.connection.options.type === "postgres" ? `$${index}` : "?";
        for (const [id, name, icon] of starterIcons) {
            await runner.query(
                `UPDATE ${q(TABLE)} SET ${q(ICON)} = ${param(1)} WHERE ${q("id")} = ${param(2)} AND ${q("name")} = ${param(3)} AND ${q(ICON)} IS NULL`,
                [icon, id, name],
            );
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, TABLE, ICON);
    }
}
