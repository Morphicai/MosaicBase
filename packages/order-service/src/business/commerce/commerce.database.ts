import { Injectable } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { Connection, EntityManager } from "typeorm";

export function isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string })?.code;
    return ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_PRIMARYKEY", "SQLITE_CONSTRAINT_UNIQUE"].includes(code);
}

@Injectable()
export class CommerceDatabase {
    private sqliteTail: Promise<unknown> = Promise.resolve();

    constructor(@InjectConnection() private readonly connection: Connection) {}

    read<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
        return this.withConnection(() => work(this.connection.manager));
    }

    transaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
        return this.withConnection(() => this.connection.transaction(work));
    }

    snapshot<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
        if (this.connection.options.type === "better-sqlite3") return this.transaction(work);
        return this.connection.transaction("REPEATABLE READ", work);
    }

    private withConnection<T>(work: () => Promise<T>): Promise<T> {
        // TypeORM shares one SQLite connection, including for readers. Queue these
        // operations so separate requests cannot join each other's transactions.
        if (this.connection.options.type !== "better-sqlite3") return work();
        const result = this.sqliteTail.then(work);
        this.sqliteTail = result.catch(() => undefined);
        return result;
    }
}
