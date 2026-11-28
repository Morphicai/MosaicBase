import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { handleApi } from "../src/lib/server-api";
import { verifyPreviewToken } from "../src/lib/core";

let upstream: ReturnType<typeof createServer>, writes: Array<{ path: string; body: unknown }>, reads: string[], permissions: string[], outcome: "ok" | "conflict" | "malformed" | "translation-slug-retry", versionAvailable: boolean;
let translationReceipts: Map<string, string>, previewAvailable: boolean;
const original = Object.fromEntries(["MOSAIC_API_URL", "MOSAIC_ADMIN_PUBLIC_URL", "MOSAIC_PORTAL_PUBLIC_URL"].map(key => [key, process.env[key]]));
const ack = { id: 9, editRevision: 3, versionId: 12, publishedVersionId: null, language: "en-US", translationGroup: "group", status: "draft", available: true };
before(async () => {
  upstream = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const path = req.url!;
    const send = (data: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ code: 200, data })); };
    if (path === "/api/user/me") return send({ id: "42", account: "editor", perms: permissions });
    if (req.method === "POST" && path === "/api/article/9/preview-snapshot/10?language=en-US") {
      if (versionAvailable) return send({ pin: { key: "example-offer", version: 5, language: "zh-CN" }, metadata: null });
      res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ statusCode: 404 })); return;
    }
    if (req.method !== "GET") {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      writes.push({ path, body });
      if (outcome === "translation-slug-retry") {
        const fingerprint = JSON.stringify(body), existing = translationReceipts.get(body.commandId);
        const reason = existing && existing !== fingerprint ? "CONTENT_COMMAND_CONFLICT" : body.slug === "current" ? "ARTICLE_SLUG_ALREADY_EXISTS" : null;
        if (reason) { res.writeHead(409, { "Content-Type": "application/json" }); res.end(JSON.stringify({ statusCode: 409, message: reason })); return; }
        translationReceipts.set(body.commandId, fingerprint);
        return send({ ...ack, id: 21, language: "zh-CN" });
      }
      if (outcome === "conflict") { res.writeHead(409, { "Content-Type": "application/json" }); res.end(JSON.stringify({ statusCode: 409, message: "CONTENT_REVISION_CONFLICT", password: "must-not-leak" })); return; }
      return send(outcome === "malformed" ? { id: 9 } : ack);
    }
    reads.push(path);
    if (path.startsWith("/api/manage/content/metadata/references/candidates?")) return send([]);
    if (path === "/api/article/9") return send({ id: 9, editRevision: 2, language: "en-US", translationGroup: "group", currentVersionId: 11, currentVersion: { id: 11, title: "Current", content: "<p>current</p>", publicationMeta: { slug: "current", categoryId: 1 } } });
    if (path === "/api/article/preview-route?language=en-US") return send({ available: previewAvailable });
    res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ statusCode: 404 }));
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  process.env.MOSAIC_API_URL = `http://127.0.0.1:${(upstream.address() as { port: number }).port}/api`;
  process.env.MOSAIC_ADMIN_PUBLIC_URL = "http://admin.example.test";
  process.env.MOSAIC_PORTAL_PUBLIC_URL = "https://site.example.test";
});
after(async () => { await new Promise<void>(resolve => upstream.close(() => resolve())); for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
beforeEach(() => { writes = []; reads = []; permissions = ["platform:content:read", "platform:content:write"]; outcome = "ok"; versionAvailable = true; previewAvailable = true; translationReceipts = new Map(); });
const call = (path: string, body: unknown, method = "POST") => handleApi(new Request("http://admin.example.test/api/" + path, { method, headers: { Origin: "http://admin.example.test", Cookie: "mosaic_admin_session=fixture-token", "Content-Type": "application/json" }, body: JSON.stringify(body) }), path);

test("requires explicit command, revision and publication version before forwarding", async () => {
  assert.equal((await call("articles", { title: "Missing", content: "body", categoryId: 1 })).status, 400);
  assert.equal((await call("articles/9", { commandId: randomUUID(), content: "body" }, "PUT")).status, 400);
  assert.equal((await call("articles/9/publish", { commandId: randomUUID(), expectedRevision: 2 })).status, 400);
  assert.deepEqual(writes, []);
});
test("forwards the displayed baseline and stable identity without reading a newer revision or accepting privileged fields", async () => {
  const input = { commandId: randomUUID(), expectedRevision: 1, content: "<p>mine</p>", userId: "other", currentVersionId: 99 };
  const response = await call("articles/9", input, "PUT");
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), ack);
  assert.deepEqual(writes, [{ path: "/api/article/9", body: { commandId: input.commandId, expectedRevision: 1, content: "<p>mine</p>" } }]);
  assert.deepEqual(reads, []);
});
test("retains article references while the draft uses the same command and revision baseline", async () => {
  const reference = { kind: "ref", scope: "shared", group: "events.ai-workshop", field: "title" };
  const input = { commandId: randomUUID(), title: "", content: "<p>body</p>", categoryId: 1, metadataReferences: { title: reference } };
  assert.equal((await call("articles", input)).status, 200);
  assert.deepEqual(writes[0].body, input);
  assert.equal((await call("articles", { ...input, metadataReferences: { title: { kind: "ref" } } })).status, 400);
  const clear = { commandId: randomUUID(), expectedRevision: 3, title: "Literal", metadataReferences: {} };
  assert.equal((await call("articles/9", clear, "PUT")).status, 200);
  assert.deepEqual(writes[1].body, clear);
});
test("previews authorized metadata with a fixed BFF route and a same-origin body", async () => {
  const route = "content/metadata/references/candidates";
  permissions = ["platform:i18n:write"];
  const request = new Request("http://admin.example.test/api/" + route + "?path=title&appKey=demo&modelKey=workshops&locale=en-US&exact=true&scope=private", {
    headers: { Cookie: "mosaic_admin_session=fixture-token" },
  });
  const candidates = await handleApi(request, route);
  assert.equal(candidates.status, 200);
  assert.equal(candidates.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(reads, ["/api/manage/content/metadata/references/candidates?locale=en-US&appKey=demo&modelKey=workshops&path=title&exact=true"]);
  const preview = "content/metadata/references/preview";
  const payload = { path: "title", field: { type: "text" }, value: { kind: "ref", scope: "shared", group: "events.ai-workshop", field: "title" } };
  assert.equal((await handleApi(new Request("http://admin.example.test/api/" + preview, {
    method: "POST", headers: { Origin: "http://other.example.test", Cookie: "mosaic_admin_session=fixture-token", "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }), preview)).status, 403);
  assert.equal((await call(preview, { ...payload, audience: "shared" })).status, 400);
  const batch = { locale: "en-US", entries: [payload, { path: "content", field: { type: "richText" }, value: "<p>Draft</p>" }] };
  assert.equal((await call(preview, { ...batch, ...payload })).status, 400);
  assert.equal((await call(preview, payload)).status, 200);
  assert.equal((await call(preview, batch)).status, 200);
  assert.deepEqual(writes, [payload, batch].map(body => ({ path: "/api/manage/content/metadata/references/preview", body })));
});
test("preserves Core's conflict code and does not retry or leak upstream fields", async () => {
  outcome = "conflict";
  const response = await call("articles/9/publish", { commandId: randomUUID(), expectedRevision: 1, versionId: 10 });
  assert.equal(response.status, 409);
  const body = await response.json(); assert.equal(body.failureCode, "CONTENT_REVISION_CONFLICT"); assert(!JSON.stringify(body).includes("must-not-leak"));
  assert.equal(writes.length, 1); assert.deepEqual(reads, []);
});
test("an incomplete create acknowledgement is unavailable rather than a completed creation", async () => {
  outcome = "malformed";
  assert.equal((await call("articles", { commandId: randomUUID(), title: "Unknown result", categoryId: 1, content: "<p>body</p>" })).status, 503);
});
test("signs the requested owned snapshot and actual language, and refuses a removed/foreign version", async () => {
  assert.equal((await call("preview-link", { articleId: "9" })).status, 400);
  assert.equal((await call("preview-link", { articleId: "9/../site", versionId: 10 })).status, 400);
  const response = await call("preview-link", { articleId: "9", versionId: 10 });
  assert.equal(response.status, 200);
  const url = new URL((await response.json()).url);
  assert.equal(url.pathname, "/en-US/preview/9");
  assert.deepEqual(verifyPreviewToken(url.searchParams.get("token")!), { actorId: "42", articleId: "9", versionId: 10, language: "en-US" });
  const signed = JSON.parse(Buffer.from(url.searchParams.get("token")!.split(".")[0], "base64url").toString("utf8"));
  assert.deepEqual(signed.promotion, { key: "example-offer", version: 5, language: "zh-CN" });
  previewAvailable = false;
  assert.deepEqual(await (await call("preview-link", { articleId: "9", versionId: 10 })).json(), { url: null, reason: "previewNotConfigured" });
  previewAvailable = true;
  versionAvailable = false;
  assert.equal((await call("preview-link", { articleId: "9", versionId: 10 })).status, 404);
});
test("permissions are checked before commands or preview ownership reads", async () => {
  permissions = [];
  assert.equal((await call("articles/9/publish", { commandId: randomUUID(), expectedRevision: 1, versionId: 10 })).status, 403);
  assert.equal((await call("preview-link", { articleId: "9", versionId: 10 })).status, 403);
  assert.deepEqual(writes, []); assert.deepEqual(reads, []);
  permissions = ["platform:content:write"];
  assert.equal((await call("articles/9/translations", { commandId: randomUUID(), sourceVersionId: 10, language: "zh-CN" })).status, 403);
  assert.deepEqual(writes, []); assert.deepEqual(reads, []);
});
test("translation retries retain one command intent when the target slug is already occupied", async () => {
  outcome = "translation-slug-retry";
  const input = { commandId: randomUUID(), sourceVersionId: 10, language: "zh-CN" };
  const first = await call("articles/9/translations", input);
  assert.equal(first.status, 200); const confirmed = await first.json();
  versionAvailable = false;
  const retry = await call("articles/9/translations", input);
  assert.equal(retry.status, 200); assert.deepEqual(await retry.json(), confirmed);
  assert.deepEqual(reads, []);
  assert(writes.every(write => write.path === "/api/article/9/translations"));
  assert.deepEqual(writes.map(write => write.body), [input, input]);
});
