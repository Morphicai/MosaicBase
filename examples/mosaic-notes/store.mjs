import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

export class InputError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}
export function parseNote(value) {
    if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        typeof value.title !== "string" ||
        !value.title.trim() ||
        value.title.trim().length > 160 ||
        typeof value.body !== "string" ||
        value.body.length > 50000 ||
        (value.published !== undefined && typeof value.published !== "boolean")
    )
        throw new InputError(
            "A title (1–160), body (up to 50000) and boolean published are required.",
        );
    return {
        title: value.title.trim(),
        body: value.body,
        published: value.published === true,
    };
}
export function parseId(value) {
    if (
        !/^[1-9]\d*$/.test(String(value)) ||
        !Number.isSafeInteger(Number(value))
    )
        throw new InputError("Invalid note identity.");
    return Number(value);
}
export function openNotesStore(filename) {
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(filename);
    chmodSync(filename, 0o600);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    function migrate() {
        const version = db.prepare("PRAGMA user_version").get().user_version;
        if (version > 1)
            throw new Error("This database requires a newer application.");
        if (version === 1) return;
        db.exec("BEGIN IMMEDIATE");
        try {
            db.exec(
                `CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1)), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL); PRAGMA user_version=1; COMMIT;`,
            );
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
    }
    migrate();
    const project = (row) =>
        row ? { ...row, published: row.published === 1 } : null;
    const get = (id) =>
        project(db.prepare("SELECT * FROM notes WHERE id=?").get(parseId(id)));
    return {
        migrate,
        version: () => db.prepare("PRAGMA user_version").get().user_version,
        list: (publishedOnly = false) =>
            db
                .prepare(
                    `SELECT * FROM notes ${
                        publishedOnly ? "WHERE published=1" : ""
                    } ORDER BY id DESC`,
                )
                .all()
                .map(project),
        get,
        create(value) {
            const note = parseNote(value),
                now = new Date().toISOString();
            const result = db
                .prepare(
                    "INSERT INTO notes(title,body,published,createdAt,updatedAt) VALUES(?,?,?,?,?)",
                )
                .run(note.title, note.body, note.published ? 1 : 0, now, now);
            return get(Number(result.lastInsertRowid));
        },
        update(id, value) {
            const note = parseNote(value);
            const result = db
                .prepare(
                    "UPDATE notes SET title=?,body=?,published=?,updatedAt=? WHERE id=?",
                )
                .run(
                    note.title,
                    note.body,
                    note.published ? 1 : 0,
                    new Date().toISOString(),
                    parseId(id),
                );
            return result.changes ? get(id) : null;
        },
        remove(id) {
            return (
                db.prepare("DELETE FROM notes WHERE id=?").run(parseId(id))
                    .changes > 0
            );
        },
        close: () => db.close(),
    };
}
