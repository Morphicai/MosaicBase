import { Connection, EntityManager } from "typeorm";

const tails = new WeakMap<Connection, Promise<unknown>>();

/** Coordinate explicit transactions sharing TypeORM's one SQLite handle.
 * Other engines retain native independent transactions. This is no process-wide
 * business lock; independent connections still require database constraints/CAS. */
export function serializeSqliteTransaction<T>(connection: Connection, execute: () => Promise<T>): Promise<T> {
    if (!["sqlite", "better-sqlite3"].includes(connection?.options?.type)) return execute();
    const result = (tails.get(connection) || Promise.resolve()).then(execute, execute);
    const tail = result.then(() => undefined, () => undefined);
    tails.set(connection, tail);
    void tail.then(() => { if (tails.get(connection) === tail) tails.delete(connection); });
    return result;
}

export function databaseTransaction<T>(manager: EntityManager, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return serializeSqliteTransaction(manager.connection, () => manager.transaction(work));
}
