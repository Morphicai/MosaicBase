import "reflect-metadata";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { createConnection, type ConnectionOptions } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { CapabilityArtifacts } from "../system/federation/capability-artifacts";
import { MF_ENTITIES } from "../system/federation/capability-registry.entity";
import { CapabilityRegistry } from "../system/federation/capability-registry.service";
import { OFFICIAL } from "../system/federation/capability-registry.contract";

/** Local operator command; the public and admin APIs cannot select built-in versions. */
async function command() {
    const [operation, producer, version, revision] = process.argv.slice(2);
    if (!["list", "import", "select", "select-set"].includes(operation) || (operation === "import" && !producer) ||
        (operation === "select" && (!Object.hasOwn(OFFICIAL, producer) || !version || !/^\d+$/.test(revision))) ||
        (operation === "select-set" && (!producer || !/^\d+$/.test(version))))
        throw new Error("Usage: mf-registry list | import <trusted-build-directory> | select <official-producer> <version> <expected-revision> | select-set <official-versions.json> <expected-revision>");
    if (process.env.NODE_ENV === "production") process.env.MOSAIC_MF_STORE ||= "/data/sqlite/mf-artifacts";
    const connection = await createConnection(createDatabaseConfig({
        entities: MF_ENTITIES, synchronize: false, fallbackSqlitePath: resolve("data/mosaic-core.sqlite"),
    }) as ConnectionOptions);
    try {
        const registry = new CapabilityRegistry(connection, new CapabilityArtifacts());
        if (operation === "import") await registry.importOfficial(resolve(producer));
        const actor = "trusted-platform-operator";
        const result = operation === "select-set"
            ? await registry.selectOfficialSet(JSON.parse(await readFile(resolve(producer), "utf8")), Number(version), actor)
            : operation === "select" ? await registry.select(producer, version, Number(revision), actor, true)
                : await registry.browse();
        console.log(JSON.stringify(result, null, 2));
    } finally { await connection.close(); }
}

void command().catch(error => { console.error(error.message); process.exitCode = 1; });
