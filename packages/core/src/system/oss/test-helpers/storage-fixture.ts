import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { mkdtemp, realpath, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { createConnection } from "typeorm";
import { OssEntity } from "../oss.entity";
import { STORAGE_ENTITIES } from "../storage.entity";
import { ContentWriteReceipt } from "../../article/entities/content-write-receipt.entity";
import { ArticleOperationLogEntity } from "../../article/entities/article-operation-log.entity";
import { ArticleEntity } from "../../article/entities/article.entity";
import { ArticleVersionEntity } from "../../article-version/entities/article-version.entity";
import { CategoryEntity } from "../../category/entities/category.entity";
import { SiteEntity } from "../../site/site.entity";
import { SiteMenuEntity } from "../../site/site-menu.entity";
import { StorageTransactions } from "../storage-transaction.service";
import { StorageCredentialService } from "../storage-credential.service";
import { StorageRegistry } from "../storage-registry.service";
import { StorageConfigurationService } from "../storage-configuration.service";
import { FileCatalog } from "../file-catalog.service";
import { FileService } from "../file.service";
import { StorageOperationService } from "../storage-operation.service";
import { StorageInventoryService } from "../storage-inventory.service";

export async function storageFixture(bootstrap = true, databaseFile?: string) {
    const directory = await realpath(await mkdtemp(join(tmpdir(), "mosaic-storage-")));
    const previous = Object.fromEntries(["STORAGE_PROVIDER", "STORAGE_DATA_DIR", "MOSAIC_STORAGE_LOCAL_ROOTS"].map(key => [key, process.env[key]]));
    process.env.STORAGE_PROVIDER = "local"; process.env.STORAGE_DATA_DIR = directory; delete process.env.MOSAIC_STORAGE_LOCAL_ROOTS;
    const history = readdirSync(join(__dirname, "../../../migrations")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "../../../migrations", name)))) as any[];
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: databaseFile || ":memory:", synchronize: false, migrations: history, entities: [...STORAGE_ENTITIES, OssEntity, ContentWriteReceipt, ArticleOperationLogEntity, ArticleEntity, ArticleVersionEntity, CategoryEntity, SiteEntity, SiteMenuEntity] });
    await db.runMigrations();
    const tx = new StorageTransactions(db), credentials = new StorageCredentialService(), registry = new StorageRegistry(db, credentials);
    const configuration = new StorageConfigurationService(db, tx, credentials, registry), catalog = new FileCatalog(db), operations = new StorageOperationService(db, tx, registry), files = new FileService(db, tx, configuration, registry, catalog, operations), inventory = new StorageInventoryService(db, tx, registry);
    if (bootstrap) await configuration.onApplicationBootstrap();
    return { db, tx, credentials, registry, configuration, catalog, operations, files, inventory, directory, async close() { registry.onModuleDestroy(); await db.close(); await rm(directory, { recursive: true, force: true }); for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } } };
}
export const imageFile = (bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWPQiFr1H4YZkDkAoLUNAx11a9UAAAAASUVORK5CYII=", "base64")): Express.Multer.File => ({ buffer: bytes, size: bytes.length, originalname: "图片.png", mimetype: "image/png" } as Express.Multer.File);
export async function streamBytes(result: { stream: AsyncIterable<any> }): Promise<Buffer> { const chunks: Buffer[] = []; for await (const chunk of result.stream) chunks.push(Buffer.from(chunk)); return Buffer.concat(chunks); }
