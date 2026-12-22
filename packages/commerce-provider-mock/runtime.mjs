import { DatabaseSync } from "node:sqlite";

export class MockError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export function requireMockEnabled(env) {
    if (env.COMMERCE_MOCK_ENABLED !== "true" || !["test", "development"].includes(env.NODE_ENV)) {
        throw new Error("Mock requires an explicitly enabled development or test environment");
    }
}

export function openMockDatabase(path) {
    const db = new DatabaseSync(path);
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    return db;
}

export function transaction(db, callback) {
    db.exec("BEGIN IMMEDIATE");
    try {
        const result = callback();
        db.exec("COMMIT");
        return result;
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}
