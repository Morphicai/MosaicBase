import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

/** Existing Domains default to no trusted email auto-link sources. */
export class AuthIdentityDomainLinkPolicy1733420000000 implements MigrationInterface {
    name = "AuthIdentityDomainLinkPolicy1733420000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await addPortableColumn(queryRunner, "op_auth_identity_domain", new TableColumn({ name: "link_policy", type: "text", isNullable: true }));
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        if (!await queryRunner.hasColumn("op_auth_identity_domain", "link_policy")) return;
        const configured = await queryRunner.query("SELECT identity_domain_id FROM op_auth_identity_domain WHERE link_policy IS NOT NULL LIMIT 1");
        if (configured.length) throw new Error("Cannot remove configured Identity Domain link policy");
        await dropPortableColumn(queryRunner, "op_auth_identity_domain", "link_policy");
    }
}
