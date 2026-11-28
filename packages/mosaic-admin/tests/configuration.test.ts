import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { handleApi } from "../src/lib/server-api";
import { parseSiteWrite } from "../src/lib/site-management-contract";
import { defaultSiteConfig } from "@mosaic-base/site-contract";

let upstream: ReturnType<typeof createServer>, permissions: string[], writes: Array<{ path: string; body: any }>, reads: string[], conflict: boolean;
const previous = Object.fromEntries(["MOSAIC_API_URL", "MOSAIC_ADMIN_PUBLIC_URL"].map(key => [key, process.env[key]]));
const row = { id: "7", namespace: "portal", key: "greeting", rowRevision: 2, translations: { "zh-CN": "原文", "en-US": "Current" }, remark: "" };
const file = { namespace: "portal", mode: "replace", entries: { constructor: { translations: { "zh-CN": "word" } } } };
const proof = { expectedNamespaceRevision: 5, previewDigest: "a".repeat(64), previewToken: "issued-proof" };
before(async () => {
  upstream = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const path = req.url!;
    const send = (data: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ code: 200, data })); };
    if (path === "/api/user/me") return send({ id: "42", account: "editor", perms: permissions });
    if (req.method === "GET") { reads.push(path); return send({ ...row, rowRevision: 99 }); }
    const body = JSON.parse(Buffer.concat(chunks).toString()); writes.push({ path, body });
    if (conflict) { res.writeHead(409, { "Content-Type": "application/json" }); res.end(JSON.stringify({ statusCode: 409, code: "I18N_REVISION_CONFLICT", message: "I18N_REVISION_CONFLICT", private: "not-forwarded" })); return; }
    if (path.endsWith("/import/preview")) return send({ namespace: "portal", ...proof, inputDigest: "b".repeat(64), changes: [], created: 1, updated: 0, skipped: 0 });
    if (path.endsWith("/import")) return send({ created: 1, updated: 0, skipped: 0, namespaceRevision: 6 });
    return send(req.method === "DELETE" ? null : { ...row, translations: body.translations ?? row.translations });
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  process.env.MOSAIC_API_URL = `http://127.0.0.1:${(upstream.address() as { port: number }).port}/api`;
  process.env.MOSAIC_ADMIN_PUBLIC_URL = "http://admin.example.test";
});
after(async () => { await new Promise<void>(resolve => upstream.close(() => resolve())); for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
beforeEach(() => { permissions = ["platform:i18n:read", "platform:i18n:write"]; writes = []; reads = []; conflict = false; });
const call = (path: string, method: string, body?: unknown, origin = "http://admin.example.test") => handleApi(new Request("http://admin.example.test/api/" + path, {
  method, headers: { Origin: origin, Cookie: "mosaic_admin_session=fixture-token", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}), path);

test("entry writes/delete require a captured revision and refuse injected identity or metadata", async () => {
  assert.equal((await call("i18n/entries/7", "PUT", { translations: row.translations })).status, 400);
  assert.equal((await call("i18n/entries/7", "DELETE", {})).status, 400);
  assert.equal((await call("i18n/entries", "POST", { ...file, id: "7", key: "greeting", translations: row.translations })).status, 400);
  assert.deepEqual(writes, []);
  const updated = await call("i18n/entries/7", "PUT", { expectedRevision: 1, translations: row.translations });
  assert.equal(updated.status, 200); assert.equal((await updated.json()).rowRevision, 2);
  assert.equal(writes[0].body.expectedRevision, 1); assert.deepEqual(reads, []);
  assert.equal((await call("i18n/entries/7", "DELETE", { expectedRevision: 2 })).status, 200);
  assert.deepEqual(writes[1], { path: "/api/system/i18n/entries/7", body: { expectedRevision: 2 } });
});
test("translation authoring expressions round-trip through the entry BFF", async () => {
  const value = { kind: "text", parts: ["Register for ", { kind: "ref", scope: "shared", group: "events.ai-workshop", field: "name" }] };
  const change = { expectedRevision: 2, translations: { "en-US": value, "zh-CN": "{{events.ai-workshop.name}}" } };
  const response = await call("i18n/entries/7", "PUT", change);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).translations, change.translations);
  assert.deepEqual(writes[0].body, change);
});
test("a referenced site name can be saved without a literal while other copy remains validated", () => {
  const fixture = defaultSiteConfig();
  const copy = { ...fixture.copy, "fr-FR": { name: "", description: " Présentation ", seo: { title: "", description: "" } } };
  const input = { config: { ...fixture, enabledLanguages: [...fixture.enabledLanguages, "fr-FR"], copy },
    expectedPresentationRevision: 2, expectedPolicyRevision: 4 };
  const metadataReferences = { "copy.fr-FR.name": { kind: "ref", scope: "shared", group: "site.brand", field: "name" } };
  assert.throws(() => parseSiteWrite(input), /site.copy.fr-FR.name/);
  const saved = parseSiteWrite({ ...input, metadataReferences }, true);
  assert.deepEqual(saved.metadataReferences, metadataReferences);
  assert.equal(saved.config.copy["fr-FR"].name, fixture.copy["en-US"].name);
  assert.equal(saved.config.copy["fr-FR"].description, "Présentation");
  assert.equal(copy["fr-FR"].name, "");
  assert.throws(() => parseSiteWrite({ ...input, config: { ...input.config, copy: {
    ...copy, "fr-FR": { ...copy["fr-FR"], description: 42 },
  } }, metadataReferences }), /site.copy.fr-FR.description/);
});
test("preview/commit use distinct exact allowlists and preserve dictionary keys", async () => {
  assert.equal((await call("i18n/import", "POST", file)).status, 400);
  assert.equal((await call("i18n/import/preview", "POST", { ...file, created: 999 })).status, 400);
  assert.equal((await call("i18n/import/preview", "POST", file)).status, 200);
  assert.equal(writes[0].path, "/api/system/i18n/import/preview");
  assert.deepEqual(writes[0].body.entries, file.entries);
  const submitted = await call("i18n/import", "POST", { ...file, ...proof });
  assert.equal(submitted.status, 200); assert.equal((await submitted.json()).created, 1);
  assert.deepEqual(writes[1].body, { ...file, ...proof }); assert.deepEqual(reads, []);
});
test("the import body supports its documented range above 256KB and enforces the UTF-8 byte boundary", async () => {
  const candidate = { ...file, entries: { large: { translations: { "zh-CN": "x".repeat(300000) } } } };
  assert.equal((await call("i18n/import/preview", "POST", candidate)).status, 200);
  assert.equal(writes.length, 1);
  assert.equal((await call("i18n/import/preview", "POST", { ...file, entries: { large: { translations: { "zh-CN": "中".repeat(360000) } } } })).status, 400);
  assert.equal(writes.length, 1);
});
test("conflicts preserve their safe code without retrying or returning upstream fields", async () => {
  conflict = true;
  const response = await call("i18n/entries/7", "PUT", { expectedRevision: 1, remark: "My input" });
  assert.equal(response.status, 409); assert.equal((await response.json()).failureCode, "I18N_REVISION_CONFLICT");
  assert.equal(writes.length, 1); assert.deepEqual(reads, []);
});
test("read-only and cross-origin operators cannot issue/commit a proof or bypass delete protection", async () => {
  permissions = ["platform:i18n:read"];
  assert.equal((await call("i18n/import/preview", "POST", file)).status, 403);
  assert.equal((await call("i18n/import", "POST", { ...file, ...proof })).status, 403);
  assert.equal((await call("i18n/entries/7", "DELETE", { expectedRevision: 2 })).status, 403);
  permissions.push("platform:i18n:write");
  assert.equal((await call("i18n/import/preview", "POST", file, "https://evil.example.test")).status, 403);
  assert.deepEqual(writes, []);
});
