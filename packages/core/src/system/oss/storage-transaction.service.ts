import { ConflictException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Connection, EntityManager } from "typeorm";
import { StoragePolicy } from "./storage.entity";
import { setTimeout as pause } from "timers/promises";
import { serializeSqliteTransaction } from "../../shared/database/transaction";
import { MEDIA_DATABASE } from "./media-database";

@Injectable()
export class StorageTransactions {
    constructor(@Inject(MEDIA_DATABASE) private readonly db: Connection) {}

    async run<T>(work: (manager: EntityManager, policy: StoragePolicy) => Promise<T>, expectedRevision?: number): Promise<T> {
        const execute = async () => {
            for (let attempt = 0; attempt < 8; attempt++) {
                const runner = this.db.createQueryRunner();
                try {
                    await runner.startTransaction();
                    const repo = runner.manager.getRepository(StoragePolicy);
                    let policy = await repo.findOne("main");
                    if (!policy) {
                        await repo.createQueryBuilder().insert().values({ id: "main", configRevision: 0, writeGate: randomUUID(), defaultStorageId: null, rules: {} }).orIgnore().execute();
                        // INSERT IGNORE can wait for another connection to create the gate.
                        // A MySQL repeatable-read snapshot taken by the first lookup cannot
                        // see that committed row; use a current locking read after admission.
                        policy = await repo.findOneOrFail("main", this.db.options.type === "mysql" ? { lock: { mode: "pessimistic_write" } } : {});
                    }
                    const next = randomUUID();
                    const result = await repo.createQueryBuilder().update().set({ writeGate: next }).where("id = :id AND writeGate = :gate", { id: "main", gate: policy.writeGate }).execute();
                    if (result.affected !== 1) { await runner.rollbackTransaction(); continue; }
                    policy = await repo.findOneOrFail("main");
                    if (expectedRevision !== undefined && expectedRevision !== policy.configRevision) throw new ConflictException("STORAGE_CONFIG_CONFLICT");
                    const value = await work(runner.manager, policy);
                    await repo.save(policy);
                    await runner.commitTransaction();
                    return value;
                } catch (error) {
                    if (runner.isTransactionActive) await runner.rollbackTransaction();
                    if (!["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error?.driverError?.code || error?.code)) throw error;
                    // Let the winning connection finish before retrying a fresh transaction.
                    // Immediate SQLite retries can exhaust the budget while starving its commit.
                    await pause(5 * (attempt + 1));
                } finally { await runner.release(); }
            }
            throw new ServiceUnavailableException("STORAGE_BUSY");
        };
        return serializeSqliteTransaction(this.db, execute);
    }
}
