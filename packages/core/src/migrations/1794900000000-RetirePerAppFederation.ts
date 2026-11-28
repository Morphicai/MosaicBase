import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { FederationConfiguration1792200000000 } from "./1792200000000-FederationConfiguration";
import { FederationRevisionIdentity1792600000000 } from "./1792600000000-FederationRevisionIdentity";
import { ApplicationOperations1792800000000 } from "./1792800000000-ApplicationOperations";

export class RetirePerAppFederation1794900000000 implements MigrationInterface {
    name = "RetirePerAppFederation1794900000000";

    async up(runner: QueryRunner) {
        for (const name of ["op_sys_federation_revision", "op_sys_federation_application", "op_sys_federation_module"])
            await runner.dropTable(name, true);
    }

    async down(runner: QueryRunner) {
        await new FederationConfiguration1792200000000().up(runner);
        for (const name of ["op_sys_federation_module", "op_sys_federation_application"])
            await runner.addColumn(name, new TableColumn({ name: "row_revision", type: "int", default: 1 }));
        await new FederationRevisionIdentity1792600000000().up(runner);
        await new ApplicationOperations1792800000000().up(runner);
    }
}
