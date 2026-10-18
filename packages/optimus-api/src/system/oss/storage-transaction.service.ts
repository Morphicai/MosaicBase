import { ConflictException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Connection, EntityManager } from "typeorm";
import { StoragePolicy } from "./storage.entity";

@Injectable()
export class StorageTransactions {
    private sqliteTail: Promise<unknown> = Promise.resolve();
    constructor(private readonly db: Connection) {}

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
                        policy = await repo.findOneOrFail("main");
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
                    if (!["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error?.code)) throw error;
                } finally { await runner.release(); }
            }
            throw new ServiceUnavailableException("STORAGE_BUSY");
        };
        if (!["sqlite", "better-sqlite3"].includes(this.db.options.type)) return execute();
        // TypeORM shares a single SQLite handle. This prevents nested transactions on that handle;
        // correctness across handles/processes still comes from the database CAS above.
        const pending = this.sqliteTail.then(execute, execute);
        this.sqliteTail = pending.catch(() => undefined);
        return pending;
    }
}
