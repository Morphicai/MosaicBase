import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openNotesStore, parseNote, parseId } from "../store.mjs";
import { renderPublic } from "../views.mjs";

test("owned SQLite retains data and publication across close/reopen and repeated migrations", () => {
    const root = mkdtempSync(join(tmpdir(), "mosaic-notes-store-"));
    let store;
    try {
        const path = join(root, "own.sqlite");
        store = openNotesStore(path);
        const draft = store.create({
            title: "Private draft",
            body: "Not public",
        });
        const publicNote = store.create({
            title: "Public note",
            body: "Published body",
            published: true,
        });
        assert.deepEqual(
            store.list(true).map((row) => row.id),
            [publicNote.id],
        );
        store.close();
        store = openNotesStore(path);
        store.migrate();
        store.migrate();
        assert.equal(store.version(), 3);
        assert.equal(store.get(draft.id).published, false);
        assert.equal(store.get(publicNote.id).body, "Published body");
        store.update(draft.id, {
            title: "Now public",
            body: "Current content",
            published: true,
        });
        assert.equal(store.list(true).length, 2);
        assert.equal(store.remove(publicNote.id), true);
        assert.equal(store.get(publicNote.id), null);
        assert.equal(store.list().length, 1);
    } finally {
        store?.close();
        rmSync(root, { recursive: true, force: true });
    }
});
test("version1 publication data survives the independent personal-table migration", () => {
    const root = mkdtempSync(join(tmpdir(), "mosaic-notes-v1-")), path = join(root, "notes.sqlite");
    let store;
    try {
        const db = new DatabaseSync(path);
        db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL); PRAGMA user_version=1;");
        db.prepare("INSERT INTO notes(title,body,published,createdAt,updatedAt) VALUES(?,?,?,?,?)").run("Published before migration", "Existing body", 1, "2026-10-16", "2026-10-16");
        db.close(); store = openNotesStore(path); store.migrate();
        assert.equal(store.version(), 3);
        assert.equal(store.list(true)[0].body, "Existing body");
        assert.equal(store.forUser({ realmKey: "client", userId: "a" }).list().length, 0);
        store.forUser({ realmKey: "client", userId: "a" }).create({ title: "New private data", body: "" });
        assert.equal(store.list().length, 1);
    } finally { store?.close(); rmSync(root, { recursive: true, force: true }); }
});
test("personal operations constrain realm and verified owner, persist and never publish", () => {
    const root = mkdtempSync(join(tmpdir(), "mosaic-personal-notes-")), path = join(root, "own.sqlite");
    let store;
    try {
        store = openNotesStore(path);
        const owner = { realmKey: "client", userId: "user-a" };
        const a = store.forUser(owner), b = store.forUser({ realmKey: "client", userId: "user-b" });
        const otherRealm = store.forUser({ realmKey: "other", userId: "user-a" });
        const note = a.create({ title: "Personal draft", body: "Secret" });
        for (const outsider of [b, otherRealm]) {
            assert.equal(outsider.get(note.id), null);
            assert.equal(outsider.update(note.id, { title: "forged", body: "forged" }), null);
            assert.equal(outsider.remove(note.id), false);
            assert.deepEqual(outsider.list(), []);
        }
        for (const extra of [{ userId: "user-b" }, { realmKey: "other" }, { published: true }])
            assert.throws(() => a.create({ title: "Injected", body: "", ...extra }));
        assert.equal(store.list().length, 0);
        assert.equal(store.list(true).length, 0);
        store.close(); store = openNotesStore(path); store.migrate();
        const reopened = store.forUser(owner);
        assert.equal(reopened.get(note.id).body, "Secret");
        assert.equal(reopened.update(note.id, { title: "Updated", body: "Saved" }).body, "Saved");
        assert.equal(reopened.remove(note.id), true);
        assert.equal(reopened.get(note.id), null);
    } finally { store?.close(); rmSync(root, { recursive: true, force: true }); }
});
test("typed fields and identities reject malformed, oversized and SQL-like inputs", () => {
    for (const input of [
        null,
        [],
        { title: "", body: "" },
        { title: "a", body: 3 },
        { title: "a", body: "", published: "true" },
        { title: "a".repeat(161), body: "" },
        { title: "a", body: "b".repeat(50001) },
    ])
        assert.throws(() => parseNote(input));
    for (const id of ["0", "1 OR 1=1", "-1", "1.2", "9007199254740992"])
        assert.throws(() => parseId(id));
    assert.equal(parseId("12"), 12);
    assert.equal(parseNote({ title: " Note ", body: "Text" }).title, "Note");
});
test("public HTML escapes application and SDK strings and keeps its own locale links", () => {
    const html = renderPublic({
        locale: "en-US",
        navigation: { home: "https://main.example.test/", root: "/team/notes", mine: "/team/notes/mine" },
        rows: [
            {
                id: 1,
                title: "<script>alert(1)</script>",
                body: "<img onerror=bad>",
            },
        ],
        site: { name: "<b>Brand</b>" },
        labels: { heading: "<svg onload=bad>" },
    });
    assert(!html.includes("<script>"));
    assert(!html.includes("<img"));
    assert(html.includes("&lt;script&gt;"));
    assert(html.includes('href="https://main.example.test/"'));
    assert(html.includes('href="/team/notes?locale=zh-CN"'));
    assert(html.includes('href="/team/notes/mine?locale=en-US"'));
    assert(html.includes('lang="en-US"'));
});
