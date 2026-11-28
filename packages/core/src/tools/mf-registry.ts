import "reflect-metadata";
import { resolve } from "node:path";
import { createConnection, type ConnectionOptions } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { CapabilityArtifacts } from "../system/federation/capability-artifacts";
import { MF_ENTITIES } from "../system/federation/capability-registry.entity";
import { CapabilityRegistry } from "../system/federation/capability-registry.service";
import { OFFICIAL } from "../system/federation/capability-registry.contract";

/** Local operator command; the public and admin APIs cannot select built-in versions. */
async function command() {
    const [operation, producer, version, revision] = process.argv.slice(2);
    if (!["list", "import", "select"].includes(operation) || (operation === "import" && !producer) ||
        (operation === "select" && (!Object.hasOwn(OFFICIAL, producer) || !version || !/^\d+$/.test(revision))))
        throw new Error("Usage: mf-registry list | import <trusted-build-directory> | select <official-producer> <version> <expected-revision>");
    if (process.env.NODE_ENV === "production") process.env.MOSAIC_MF_STORE ||= "/data/sqlite/mf-artifacts";
    const connection = await createConnection(createDatabaseConfig({
        entities: MF_ENTITIES, synchronize: false, fallbackSqlitePath: resolve("data/mosaic-core.sqlite"),
    }) as ConnectionOptions);
    try {
        const registry = new CapabilityRegistry(connection, new CapabilityArtifacts());
        if (operation === "import") await registry.importOfficial(resolve(producer));
        const result = operation !== "select" ? await registry.browse()
            : await registry.select(producer, version, Number(revision), "trusted-platform-operator", true);
        console.log(JSON.stringify(result, null, 2));
    } finally { await connection.close(); }
}

void command().catch(error => { console.error(error.message); process.exitCode = 1; });
