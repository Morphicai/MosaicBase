import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
        assert.equal(store.version(), 1);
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
        scope: "notes",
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
    assert(html.includes("/notes?locale=zh-CN"));
    assert(html.includes('lang="en-US"'));
});
