import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn } from "./schema/portable-data";

/** Human-readable labels are metadata and never change Runtime identity/configuration. */
export class AuthSourceDisplayNames1733450000000 implements MigrationInterface {
    name = "AuthSourceDisplayNames1733450000000";
    async up(runner: QueryRunner): Promise<void> {
        for (const table of ["op_auth_provider_integration", "op_auth_connection"]) {
            await addPortableColumn(runner, table, new TableColumn({ name: "display_name", type: "varchar", length: "100", default: "''" }));
        }
    }
    async down(): Promise<void> { throw new Error("Source display labels are maintained by forward migrations"); }
}
