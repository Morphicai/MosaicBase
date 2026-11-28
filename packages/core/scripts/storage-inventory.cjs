// Run only with deployment-injected environment. Does not load .env, run migrations/seeds or bootstrap Core.
require("reflect-metadata");
const fs = require("node:fs"), path = require("node:path");
const { createConnection } = require("typeorm");
const { createDatabaseConfig } = require("@mosaic-base/database-config");
const root = path.resolve(__dirname, "../dist/src/system/oss");
const { OssEntity } = require(path.join(root, "oss.entity"));
const { STORAGE_ENTITIES } = require(path.join(root, "storage.entity"));
const { StorageTransactions } = require(path.join(root, "storage-transaction.service"));
const { StorageCredentialService } = require(path.join(root, "storage-credential.service"));
const { StorageRegistry } = require(path.join(root, "storage-registry.service"));
const { StorageInventoryService } = require(path.join(root, "storage-inventory.service"));

(async () => {
    const [command, file, confirm] = process.argv.slice(2);
    if (command !== "inventory" && !(command === "apply" && file && confirm === "--apply")) throw new Error("Usage: storage-inventory.cjs inventory | apply manifest.json --apply");
    if (!process.env.DATABASE_PROVIDER) throw new Error("Explicit DATABASE_PROVIDER is required");
    if (process.env.DATABASE_PROVIDER === "sqlite" && (!process.env.SQLITE_DATABASE_PATH || !fs.existsSync(process.env.SQLITE_DATABASE_PATH))) throw new Error("Explicit existing SQLITE_DATABASE_PATH is required");
    if (!["sqlite", "mysql"].includes(process.env.DATABASE_PROVIDER)) throw new Error("This storage conversion has been verified for SQLite and MySQL only");
    const db = await createConnection({ ...createDatabaseConfig({ entities: [OssEntity, ...STORAGE_ENTITIES], synchronize: false }), logging: false });
    const registry = new StorageRegistry(db, new StorageCredentialService());
    try {
        const service = new StorageInventoryService(db, new StorageTransactions(db), registry);
        const result = command === "inventory" ? await service.inventory() : await service.apply(JSON.parse(fs.readFileSync(file, "utf8")));
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    } finally { registry.onModuleDestroy(); await db.close(); }
})().catch(error => { console.error(error?.getResponse?.()?.message || "Storage inventory failed; check the explicit database, mapping and connection configuration"); process.exitCode = 1; });
