import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const TABLE = "op_sys_category";
const ICON = "icon";
const starterIcons = [
    ["blog", "Blog", "book-open"],
    ["announcements", "Announcements", "megaphone"],
    ["product", "Product updates", "rocket"],
    ["research", "Research", "flask-conical"],
    ["safety", "Safety & trust", "shield-check"],
    ["case-studies", "Customer stories", "briefcase-business"],
    ["news", "News", "newspaper"],
    ["activity", "Activity", "calendar-days"],
    ["announcement", "Announcement", "megaphone"],
] as const;

export class CategoryIcons1794700000000 implements MigrationInterface {
    name = "CategoryIcons1794700000000";

    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, TABLE, new TableColumn({ name: ICON, type: "varchar", length: "32", isNullable: true }));
        const q = (name: string) => runner.connection.driver.escape(name);
        const param = (index: number) => runner.connection.options.type === "postgres" ? `$${index}` : "?";
        for (const [code, name, icon] of starterIcons) {
            await runner.query(
                `UPDATE ${q(TABLE)} SET ${q(ICON)} = ${param(1)} WHERE ${q("code")} = ${param(2)} AND ${q("name")} = ${param(3)} AND ${q(ICON)} IS NULL`,
                [icon, code, name],
            );
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, TABLE, ICON);
    }
}
