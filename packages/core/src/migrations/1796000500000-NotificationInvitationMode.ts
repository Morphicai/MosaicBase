import { MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables } from "@mosaic-base/database-config";
import { insertIgnore } from "./schema/portable-data";

const modeTable = {
    name: "op_msg_invitation_delivery",
    columns: [
        { name: "id", type: "varchar", length: "16", isPrimary: true },
        { name: "mode", type: "varchar", length: "20" },
        { name: "revision", type: "int" },
    ],
};
const invitation = "op_auth_admin_invitation";
const columns = [
    { name: "delivery_locale", type: "varchar", length: "63", isNullable: true },
    { name: "delivery_unconfirmed", type: "boolean", default: false },
];

export class NotificationInvitationMode1796000500000 implements MigrationInterface {
    name = "NotificationInvitationMode1796000500000";

    async up(runner: QueryRunner) {
        await createPortableTables(runner, [modeTable], { Table, TableIndex, TableForeignKey });
        await insertIgnore(runner, modeTable.name, { id: "default", mode: "legacy", revision: 1 });
        const table = await runner.getTable(invitation);
        for (const column of columns) {
            if (!table?.findColumnByName(column.name)) await runner.addColumn(invitation, new TableColumn(column));
        }
    }

    async down(runner: QueryRunner) {
        const table = await runner.getTable(invitation);
        for (const column of [...columns].reverse()) {
            if (table?.findColumnByName(column.name)) await runner.dropColumn(invitation, column.name);
        }
        await dropPortableTables(runner, [modeTable]);
    }
}
