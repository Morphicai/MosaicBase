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
        if (version > 3)
            throw new Error("This database requires a newer application.");
        if (version === 3) return;
        db.exec("BEGIN IMMEDIATE");
        try {
            if (version === 0) db.exec(
                `CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1)), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);`,
            );
            if (version < 2) db.exec(`CREATE TABLE user_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, realmKey TEXT NOT NULL, userId TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
                CREATE INDEX user_notes_owner ON user_notes(realmKey,userId,id);
                `);
            db.exec(`CREATE TABLE note_admin_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, noteId INTEGER NOT NULL,
                operatorId TEXT NOT NULL, action TEXT NOT NULL, createdAt TEXT NOT NULL
            ); PRAGMA user_version=3; COMMIT;`);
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
    function write(operatorId, action, change) {
        db.exec("BEGIN IMMEDIATE");
        try {
            const row = change();
            if (row && operatorId != null) {
                db.prepare("INSERT INTO note_admin_events(noteId,operatorId,action,createdAt) VALUES(?,?,?,?)")
                    .run(row.id, String(operatorId), action, new Date().toISOString());
            }
            db.exec("COMMIT");
            return row;
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
    }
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
        create(value, operatorId) {
            const note = parseNote(value), now = new Date().toISOString();
            return write(operatorId, "create", () => {
                const result = db.prepare("INSERT INTO notes(title,body,published,createdAt,updatedAt) VALUES(?,?,?,?,?)")
                    .run(note.title, note.body, note.published ? 1 : 0, now, now);
                return get(Number(result.lastInsertRowid));
            });
        },
        update(id, value, operatorId) {
            const note = parseNote(value);
            return write(operatorId, "update", () => {
                const result = db.prepare("UPDATE notes SET title=?,body=?,published=?,updatedAt=? WHERE id=?")
                    .run(note.title, note.body, note.published ? 1 : 0, new Date().toISOString(), parseId(id));
                return result.changes ? get(id) : null;
            });
        },
        remove(id, operatorId) {
            const noteId = parseId(id);
            return !!write(operatorId, "delete", () =>
                db.prepare("DELETE FROM notes WHERE id=?").run(noteId).changes ? { id: noteId } : null);
        },
        forUser({ realmKey, userId }) {
            if (!realmKey || !userId) throw new InputError("Verified user required.", 401);
            const get = (id) => db.prepare("SELECT id,title,body,createdAt,updatedAt FROM user_notes WHERE realmKey=? AND userId=? AND id=?").get(realmKey, userId, parseId(id)) || null;
            const parse = (value) => {
                if (!value || Object.keys(value).some(key => !["title", "body"].includes(key)))
                    throw new InputError("Only title and body are writable.");
                return parseNote(value);
            };
            return {
                list: () => db.prepare("SELECT id,title,body,createdAt,updatedAt FROM user_notes WHERE realmKey=? AND userId=? ORDER BY id DESC").all(realmKey, userId),
                get,
                create(value) {
                    const note = parse(value), now = new Date().toISOString();
                    const result = db.prepare("INSERT INTO user_notes(realmKey,userId,title,body,createdAt,updatedAt) VALUES(?,?,?,?,?,?)").run(realmKey, userId, note.title, note.body, now, now);
                    return get(Number(result.lastInsertRowid));
                },
                update(id, value) {
                    const note = parse(value);
                    const result = db.prepare("UPDATE user_notes SET title=?,body=?,updatedAt=? WHERE realmKey=? AND userId=? AND id=?").run(note.title, note.body, new Date().toISOString(), realmKey, userId, parseId(id));
                    return result.changes ? get(id) : null;
                },
                remove: id => db.prepare("DELETE FROM user_notes WHERE realmKey=? AND userId=? AND id=?").run(realmKey, userId, parseId(id)).changes > 0,
            };
        },
        close: () => db.close(),
    };
}
