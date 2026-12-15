import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const bindings = "op_auth_realm_connection";

export class AuthPublicationRevision1798600000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, bindings, new TableColumn({ name: "publication_revision", type: "int", default: 0 }));
        await addPortableColumn(runner, bindings, new TableColumn({ name: "last_publication_command", type: "varchar", length: "64", isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, bindings, "last_publication_command");
        await dropPortableColumn(runner, bindings, "publication_revision");
    }
}
