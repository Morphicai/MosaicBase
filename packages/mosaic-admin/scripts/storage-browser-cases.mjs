import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";

/** Selectors confirmed with the isolated DOM/ARIA exploration on 2026-10-19; editor flow reuses media acceptance roles. */
export async function runStorageBrowserCases({ page, context, browser, origin, apiOrigin, command, startSite, endpoint, storageCredentials, artifacts, root, password, production }) {
  page.setDefaultTimeout(25000);
  const requireCore = createRequire(join(root, "packages/optimus-api/package.json")), sharp = requireCore("sharp");
  const { createOptimusClient } = createRequire(join(root, "packages/client-sdk/package.json"))("./dist/index.js");
  const { PlatformClient, PlatformApiError } = createRequire(join(root, "packages/platform-client/package.json"))("./dist/index.js");
  const blue = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#286dc6" } }).png().toBuffer(), red = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#d45039" } }).png().toBuffer();
  const hash = bytes => createHash("sha256").update(bytes).digest("hex"), checks = [];
  const check = async (label, work) => { await work(); checks.push(label); console.log("PASS " + label); };
  const dialog = () => page.getByRole("dialog");
  const settleVisuals = () => page.evaluate(async () => { await document.fonts.ready; await Promise.allSettled(document.getAnimations().map(animation => animation.finished)); });
  const adminCookie = (await context.cookies()).find(cookie => cookie.name === "mosaic_admin_session");
  const rawToken = decodeURIComponent(adminCookie.value), adminToken = rawToken.startsWith("Bearer ") ? rawToken : "Bearer " + rawToken;
  async function core(path, method = "GET", body) { const response = await fetch(apiOrigin + "/api/" + path, { method, headers: { Authorization: adminToken, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); const result = await response.json(); assert(response.ok && result.code === 200, `isolated Core ${method} ${path} must pass (HTTP ${response.status})`); return result.data; }
  async function bff(path, method = "GET", body) { const response = await context.request.fetch(origin + "/api/" + path, { method, headers: { Origin: origin }, ...(body ? { data: body } : {}) }); assert.equal(response.status(), 200, "BFF operation " + path); return response.json(); }
  async function choose(label, value, scope = page) { await scope.getByRole("combobox", { name: label, exact: true }).click(); await page.getByRole("option", { name: value, exact: true }).click(); }
  async function closeDialog() { await dialog().getByRole("button", { name: "Close", exact: true }).last().click(); await dialog().waitFor({ state: "hidden" }); }
  async function upload(name, bytes, visibility = "public") {
    await choose("Upload visibility", visibility === "public" ? "Public" : "Private");
    const response = page.waitForResponse(value => value.url().endsWith("/api/media/upload") && value.request().method() === "POST");
    await page.getByLabel("Choose files", { exact: true }).setInputFiles({ name, mimeType: "image/png", buffer: bytes });
    const result = await response; assert.equal(result.status(), 200); const item = await result.json(); assert.equal(item.status, "ready");
    await page.getByText(name, { exact: true }).first().waitFor(); return item;
  }
  const card = name => page.locator('[data-slot="card"]').filter({ has: page.getByText(name, { exact: true }) }).first();
  async function addConnection(name, key, bucket, thumbnailBucket = "") {
    await page.getByRole("button", { name: "Add connection", exact: true }).click();
    await dialog().getByLabel("Display name", { exact: true }).fill(name); await dialog().getByLabel("Connection key", { exact: true }).fill(key);
    await choose("Provider", "RustFS", dialog());
    await dialog().getByLabel("Endpoint", { exact: true }).fill(endpoint); await dialog().getByLabel("File bucket", { exact: true }).fill(bucket);
    if (thumbnailBucket) await dialog().getByLabel("Thumbnail bucket", { exact: true }).fill(thumbnailBucket);
    await dialog().getByLabel("Access key ID", { exact: true }).fill(storageCredentials.accessKeyId); await dialog().getByLabel("Secret access key", { exact: true }).fill(storageCredentials.secretAccessKey);
    const response = page.waitForResponse(value => value.url().endsWith("/api/storage/connections") && value.request().method() === "POST");
    await dialog().getByRole("button", { name: "Save connection", exact: true }).click(); assert.equal((await response).status(), 200);
    await dialog().getByRole("tab", { name: "Validate and apply", exact: true }).waitFor();
    assert.equal(await dialog().getByRole("button", { name: "Apply selected configuration", exact: true }).isEnabled(), false);
    await dialog().getByRole("button", { name: "Test selected configuration", exact: true }).click();
    await dialog().getByText("Validation passed. This configuration can be applied.", { exact: true }).waitFor();
    await dialog().getByRole("checkbox", { name: "Also use as the default upload location", exact: true }).check();
    await dialog().getByRole("button", { name: "Apply selected configuration", exact: true }).click();
    await dialog().getByText("Configuration applied to subsequent operations.", { exact: true }).waitFor();
    const data = await bff("storage/configuration"), connection = data.connections.find(item => item.key === key); assert.equal(data.defaultStorageId, connection.storageId);
    await closeDialog(); return connection;
  }

  await check("storage reads and writes are protected by session, independent permission and Origin checks", async () => {
    assert.equal((await fetch(origin + "/api/storage/configuration")).status, 401);
    const denied = await context.request.post(origin + "/api/storage/configuration/commit", { headers: { Origin: "http://wrong.test" }, data: {} }); assert.equal(denied.status(), 403);
    assert.equal(await page.locator('select:not([aria-hidden="true"])').count(), 0);
    assert(await page.getByRole("combobox", { name: "Default upload location", exact: true }).evaluate(element => element.tagName === "BUTTON"));
  });
  await page.goto(origin + "/media");
  const local = await upload("Storage Local.png", blue);
  await check("ordinary media uploads still use the original Local connection and serve real bytes", async () => { assert.equal(local.storageName, "Default storage"); const response = await fetch(new URL(local.url, origin)); assert.equal(hash(Buffer.from(await response.arrayBuffer())), hash(blue)); });
  await page.goto(origin + "/storage");
  let first, second;
  await check("the UI saves, validates and explicitly applies a real RustFS connection with a separate thumbnail bucket", async () => { first = await addConnection("RustFS A", "rustfs-a", "mosaic-ui-a", "mosaic-ui-a-thumbnails"); });
  await page.goto(origin + "/media"); const a = await upload("Storage A.png", red), privateA = await upload("Storage private A.png", blue, "private");
  await check("media projections name their connection and preview/copy use the actual registered resource", async () => {
    assert.equal(a.storageId, first.storageId); assert.equal(privateA.accessType, "private");
    await card("Storage A.png").getByRole("button", { name: "Preview Storage A.png", exact: true }).first().click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"] img')?.naturalWidth === 64);
    await closeDialog();
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await card("Storage A.png").getByRole("button", { name: "Copy URL for Storage A.png", exact: true }).click();
    await page.getByRole("menuitem", { name: "Copy path", exact: true }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), a.url);
    const thumb = await context.request.get(origin + "/api/media/" + privateA.id + "/content?variant=thumbnail"); assert.equal(thumb.status(), 200); assert.match(thumb.headers()["cache-control"], /no-store/); assert.equal((await sharp(await thumb.body()).metadata()).format, "jpeg");
    assert.equal((await fetch(origin + "/api/media/" + privateA.id + "/content")).status, 401);
  });
  await page.goto(origin + "/storage");
  await check("a second UI connection switches new writes while Local and previous RustFS images remain readable", async () => { second = await addConnection("RustFS B", "rustfs-b", "mosaic-ui-b"); for (const [item, bytes] of [[local, blue], [a, red]]) assert.equal(hash(Buffer.from(await (await fetch(new URL(item.url, origin))).arrayBuffer())), hash(bytes)); });
  await page.goto(origin + "/media"); const b = await upload("Storage B.png", blue);
  assert.equal(b.storageId, second.storageId);
  await check("a lost upload response retries with the same id and creates exactly one confirmed media record", async () => {
    let firstId, repeatedId;
    await page.route("**/api/media/upload", async route => {
      const response = await route.fetch();
      firstId = (await response.json()).id;
      assert.equal(response.status(), 200); await route.abort();
    }, { times: 1 });
    await page.getByLabel("Choose files", { exact: true }).setInputFiles({ name: "Lost response.png", mimeType: "image/png", buffer: red });
    await page.getByRole("button", { name: "Retry failed files (1)", exact: true }).waitFor();
    const response = page.waitForResponse(value => value.url().endsWith("/api/media/upload") && value.request().method() === "POST");
    await page.getByRole("button", { name: "Retry failed files (1)", exact: true }).click(); const retried = await response;
    repeatedId = (await retried.json()).id; assert(firstId && firstId === repeatedId);
    assert.equal(retried.status(), 200); assert.equal((await bff("media?keyword=Lost%20response.png")).total, 1);
  });
  await check("a real pending deletion is visible as pending, then the Storage UI retries its exact RustFS objects", async () => {
    const unused = await upload("Pending delete.png", red);
    await command({ action: "storage-fail-next-delete" });
    await card("Pending delete.png").getByRole("button", { name: "Delete Pending delete.png", exact: true }).click();
    await dialog().getByLabel("Confirm filename", { exact: true }).fill("Pending delete.png");
    await dialog().getByRole("button", { name: "Delete", exact: true }).click(); await dialog().waitFor({ state: "hidden" });
    await card("Pending delete.png").getByText("Deletion pending", { exact: true }).first().waitFor();
    const operation = (await bff("storage/operations?status=unfinished")).items.find(item => Number(item.fileId) === Number(unused.id)); assert(operation);
    await page.goto(origin + "/storage");
    await page.getByRole("table", { name: "Operations and recovery", exact: true }).getByRole("row").filter({ hasText: operation.operationId.slice(0, 8) }).getByRole("button", { name: "Retry operation", exact: true }).click();
    await page.getByText("Operation processed. Review its current status.", { exact: true }).waitFor();
    assert.equal((await bff("media?keyword=Pending%20delete.png")).total, 0);
    assert.equal((await fetch(new URL(unused.url, origin))).status, 404);
    assert.equal(hash(Buffer.from(await (await fetch(new URL(b.url, origin))).arrayBuffer())), hash(blue));
  });
  await page.goto(origin + "/storage");
  await check("failed candidate validation retains the active credentials, health and original image bytes", async () => {
    await page.getByRole("table", { name: "Connections", exact: true }).getByRole("row").filter({ hasText: "RustFS A" }).getByRole("button", { name: "Manage connection", exact: true }).click();
    await dialog().getByRole("tab", { name: "Connection settings", exact: true }).click();
    await dialog().getByLabel("Access key ID", { exact: true }).fill(storageCredentials.accessKeyId); await dialog().getByLabel("Secret access key", { exact: true }).fill("synthetic-rejected-secret");
    await dialog().getByRole("button", { name: "Save candidate", exact: true }).click();
    await dialog().getByRole("tab", { name: "Validate and apply", exact: true }).waitFor();
    await dialog().getByRole("button", { name: "Test selected configuration", exact: true }).click();
    await dialog().getByRole("alert").waitFor();
    assert.equal(await dialog().getByRole("button", { name: "Apply selected configuration", exact: true }).isEnabled(), false);
    const snapshot = await bff("storage/configuration"), active = snapshot.connections.find(item => item.storageId === first.storageId); assert.equal(active.activeRevisionId, first.activeRevisionId); assert.equal(active.health, "healthy");
    assert.equal(hash(Buffer.from(await (await fetch(new URL(a.url, origin))).arrayBuffer())), hash(red));
    await closeDialog();
  });
  await check("a stale creation preserves all input, including masked credentials, and succeeds only after explicit refresh", async () => {
    await page.getByRole("button", { name: "Add connection", exact: true }).click(); await dialog().getByLabel("Display name", { exact: true }).fill("Conflict candidate"); await dialog().getByLabel("Connection key", { exact: true }).fill("conflict-candidate"); await choose("Provider", "RustFS", dialog());
    await dialog().getByLabel("Endpoint", { exact: true }).fill(endpoint); await dialog().getByLabel("File bucket", { exact: true }).fill("mosaic-ui-b"); await dialog().getByLabel("Object prefix", { exact: true }).fill("conflict"); await dialog().getByLabel("Access key ID", { exact: true }).fill(storageCredentials.accessKeyId); await dialog().getByLabel("Secret access key", { exact: true }).fill(storageCredentials.secretAccessKey);
    const snapshot = await core("system/storage/configuration"); await core("system/storage/connections", "POST", { key: "concurrent-writer", name: "Concurrent writer", provider: "local", locator: { rootId: "default", prefix: "concurrent" }, expectedConfigRevision: snapshot.configRevision });
    await dialog().getByRole("button", { name: "Save connection", exact: true }).click(); await dialog().getByRole("alert").waitFor();
    assert.equal(await dialog().getByLabel("Display name", { exact: true }).inputValue(), "Conflict candidate"); assert((await dialog().getByLabel("Secret access key", { exact: true }).inputValue()) === storageCredentials.secretAccessKey, "masked credential input is retained");
    await dialog().getByRole("button", { name: "Load latest configuration and keep input", exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.getAttribute("aria-busy") === "false");
    await dialog().getByRole("button", { name: "Save connection", exact: true }).click(); await dialog().getByRole("tab", { name: "Validate and apply", exact: true }).waitFor(); await closeDialog();
  });
  await check("English/Chinese, dark mode, 360px and keyboard scrolling preserve the shadcn layout", async () => {
    await page.getByRole("combobox", { name: "Interface language", exact: true }).click(); await page.getByRole("option", { name: "简体中文", exact: true }).click(); await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    await page.getByRole("heading", { name: "存储", level: 2, exact: true }).waitFor(); await page.getByRole("button", { name: "切换主题", exact: true }).click(); await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await settleVisuals();
    await page.screenshot({ path: join(artifacts, "storage-dark-zh.png"), fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 360, height: 780 }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const region = page.getByRole("region", { name: "存储连接", exact: true }); await region.focus(); await page.keyboard.press("ArrowRight"); await page.waitForFunction(() => [...document.querySelectorAll('[role="region"]')].some(element => element.scrollLeft > 0));
    await page.screenshot({ path: join(artifacts, "storage-mobile-zh.png"), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "添加连接", exact: true }).click(); assert(await dialog().evaluate(element => element.getBoundingClientRect().right <= innerWidth && element.scrollWidth <= element.clientWidth)); await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 1000 }); await page.getByRole("button", { name: "切换主题", exact: true }).click();
    await page.getByRole("combobox", { name: "界面语言", exact: true }).click(); await page.getByRole("option", { name: "English", exact: true }).click(); await page.waitForFunction(() => document.documentElement.lang === "en-US");
    await page.getByRole("table", { name: "Operations and recovery", exact: true }).getByRole("columnheader").first().waitFor();
    assert.equal(await page.getByRole("table", { name: "Operations and recovery", exact: true }).getByRole("columnheader").count(), 6, "language switches preserve the six semantic columns");
    await settleVisuals();
    await page.screenshot({ path: join(artifacts, "storage-light-en.png"), fullPage: true, animations: "disabled" });
  });
  await check("read-only operators can inspect Storage without receiving a configuration write capability", async () => {
    const prepared = await command({ action: "prepare" }); await command({ action: "permissions", perms: ["platform:storage:read"] });
    const readContext = await browser.newContext(); await readContext.request.post(origin + "/api/preferences", { headers: { Origin: origin }, data: { locale: "en-US" } });
    const viewer = await readContext.newPage(); await viewer.goto(origin + "/login"); await viewer.getByLabel("Account", { exact: true }).fill(prepared.editorAccount); await viewer.getByLabel("Password", { exact: true }).fill(password); await viewer.getByRole("button", { name: "Sign in", exact: true }).click(); await viewer.waitForURL(origin + "/"); await viewer.goto(origin + "/storage");
    await viewer.getByText("Your account has read-only storage access.", { exact: true }).waitFor(); assert.equal(await viewer.getByRole("button", { name: "Add connection", exact: true }).isEnabled(), false);
    assert.equal((await readContext.request.post(origin + "/api/storage/connections", { headers: { Origin: origin }, data: {} })).status(), 403); await readContext.close();
  });
  await page.goto(origin + "/storage");
  await check("purpose rules select RustFS A while ordinary media continues to use default RustFS B", async () => {
    await choose("Article images", "RustFS A"); await choose("Site brand images", "RustFS A");
    await page.getByRole("button", { name: "Save upload locations", exact: true }).click(); await page.getByText("Upload locations saved.", { exact: true }).waitFor();
    const policy = await bff("storage/configuration"); assert.equal(policy.defaultStorageId, second.storageId); assert.equal(policy.rules["article-image"], first.storageId); assert.equal(policy.rules["site-brand"], first.storageId);
  });
  await page.goto(origin + "/articles/editor/new"); await page.locator("#a-title").fill("Storage composition"); await page.locator("#a-slug").fill("storage-composition"); await page.locator(".ProseMirror[contenteditable=true]").fill("Real files from composed storage connections."); await page.getByRole("button", { name: "Insert image", exact: true }).click();
  let bodyMedia;
  await check("article-picker uploads declare the trusted article purpose and default to public image access", async () => {
    assert((await dialog().getByRole("combobox", { name: "Upload visibility", exact: true }).innerText()).includes("Public"));
    const response = page.waitForResponse(value => value.url().endsWith("/api/media/upload") && value.request().method() === "POST");
    await dialog().getByLabel("Choose files", { exact: true }).setInputFiles({ name: "Article choice.png", mimeType: "image/png", buffer: blue });
    const result = await response; assert.equal(result.status(), 200); bodyMedia = await result.json(); assert.equal(bodyMedia.storageId, first.storageId); assert.equal(bodyMedia.accessType, "public");
  });
  await dialog().getByRole("button", { name: "Article choice.png" }).click(); await dialog().waitFor({ state: "hidden" });
  await page.getByRole("button", { name: /Choose or upload cover images/ }).click(); await dialog().getByRole("button", { name: "Storage Local.png" }).click();
  await page.getByRole("combobox", { name: "Categories", exact: true }).click(); await page.getByRole("option", { name: "News", exact: true }).click(); await page.getByRole("button", { name: "Publish", exact: true }).click(); await page.waitForURL(/\/articles\/editor\/\d+$/);
  const sdk = createOptimusClient({ apiBaseUrl: apiOrigin + "/api", appId: "storage-browser" });
  await check("the editor inserts ready public media and published SDK content preserves Local and RustFS URLs", async () => { const article = await sdk.article.getBySlug("storage-composition", "en-US"); assert(article.content.includes(bodyMedia.url)); assert(article.coverImages.includes(local.url)); });
  await page.goto(origin + "/site"); await page.getByRole("tab", { name: "Brand", exact: true }).click(); await page.getByRole("button", { name: "Choose from media library", exact: true }).click();
  let brandMedia;
  await check("site-brand picker uploads declare their purpose and persist the configured public logo", async () => {
    const response = page.waitForResponse(value => value.url().endsWith("/api/media/upload") && value.request().method() === "POST"); await dialog().getByLabel("Choose files", { exact: true }).setInputFiles({ name: "Site brand choice.png", mimeType: "image/png", buffer: red }); const result = await response; assert.equal(result.status(), 200); brandMedia = await result.json(); assert.equal(brandMedia.storageId, first.storageId);
    await dialog().getByRole("button", { name: "Site brand choice.png" }).click(); await dialog().waitFor({ state: "hidden" }); const saved = page.waitForResponse(value => value.url().endsWith("/api/site") && value.request().method() === "PUT"); await page.getByRole("button", { name: "Save all", exact: true }).click(); assert.equal((await saved).status(), 200); await page.getByRole("alert").getByText("Saved", { exact: true }).waitFor();
    await page.waitForFunction(url => [...document.querySelectorAll("img")].some(image => image.getAttribute("src") === url && image.naturalWidth > 0), brandMedia.url);
    const value = await sdk.site.getConfig("en-US"); assert.equal(value.logoUrl, brandMedia.url);
  });
  const siteOrigin = await startSite(adminToken);
  await check("the actual default Portal and Mosaic Site consume published images through their MF SDK composition", async () => { const visitor = await browser.newPage(); await visitor.goto(siteOrigin + "/en-US/blog/storage-composition"); await visitor.locator("article img").first().waitFor(); await visitor.waitForFunction(() => [...document.querySelectorAll("article img")].every(image => image.complete && image.naturalWidth > 0)); assert.equal(hash(Buffer.from(await (await fetch(new URL(local.url, siteOrigin))).arrayBuffer())), hash(blue)); assert.equal(hash(Buffer.from(await (await fetch(new URL(b.url, siteOrigin))).arrayBuffer())), hash(blue)); await visitor.screenshot({ path: join(artifacts, "storage-site-article.png"), fullPage: true, animations: "disabled" }); await visitor.close(); });
  const source = await core("auth/onboarding/sources", "POST", { providerKind: "username-password", displayName: "Storage private client", values: { allowUsername: true, allowEmail: false, allowPhone: false, registrationEnabled: true, minimumPasswordLength: 10, maximumPasswordLength: 128 } });
  await core(`auth/control/connections/${source.sourceKey}/status`, "POST", { enabled: true }); await core("auth/control/realms/default-client/connections", "POST", { connectionId: String(source.source.connectionId), enabled: true, isDefault: true });
  async function client(realm = "default-client") { const owner = await browser.newContext(); const result = await owner.request.post(siteOrigin + `/api/auth/realms/${realm}/connections/${source.sourceKey}/register`, { data: { username: "storage_" + randomUUID().slice(0, 8), password: "Mosaic-" + randomBytes(24).toString("hex") } }); assert.equal(result.status(), 200); const cookie = (await owner.cookies()).find(item => item.name === "clientAccessToken"); assert(cookie, "real registration provides a private session"); return { owner, token: cookie.value }; }
  await check("real client sessions and the Node SDK upload/read private bytes while denying other users, realms and anonymous callers", async () => {
    const one = await client(), two = await client(); const platform = new PlatformClient({ baseUrl: siteOrigin + "/api" });
    const file = await platform.uploadFile({ buffer: red, originalname: "client-private.png", mimetype: "image/png" }, { token: one.token, uploadId: randomUUID(), needThumbnail: true });
    assert.equal(file.storageId, second.storageId); assert.equal(file.publicUrl, undefined); assert.equal(hash((await platform.downloadFile(file.id, { token: one.token })).bytes), hash(red));
    await assert.rejects(platform.downloadFile(file.id, { token: two.token }), error => error instanceof PlatformApiError && error.status === 403);
    await assert.rejects(platform.downloadFile(file.id, { token: adminToken.replace(/^Bearer /, "") }), error => error instanceof PlatformApiError && error.status === 401);
    assert.equal((await fetch(new URL(file.contentUrl, siteOrigin))).status, 401);
    const auth = await core("auth/control/summary"); const defaultRealm = auth.realms.find(item => item.realmKey === "default-client"); await core("auth/control/realms", "POST", { realmKey: "storage-other", name: "Other storage realm", identityDomainId: String(defaultRealm.identityDomainId) }); await core("auth/control/realms/storage-other/connections", "POST", { connectionId: String(source.source.connectionId), enabled: true, isDefault: true });
    const otherRealm = await client("storage-other"); await assert.rejects(platform.downloadFile(file.id, { token: otherRealm.token }), error => error instanceof PlatformApiError && error.status === 403);
    await one.owner.close(); await two.owner.close(); await otherRealm.owner.close();
  });
  await page.goto(origin + "/storage");
  await check("disabling requires exact impact confirmation, blocks old reads and restores them without moving objects", async () => {
    await page.getByRole("button", { name: "Connection actions for RustFS A", exact: true }).click(); await page.getByRole("menuitem", { name: "Disable", exact: true }).click();
    assert.equal(await dialog().getByRole("button", { name: "Confirm change", exact: true }).isEnabled(), false); await dialog().getByRole("checkbox").check(); await dialog().getByRole("button", { name: "Confirm change", exact: true }).click(); await dialog().waitFor({ state: "hidden" });
    assert.equal((await fetch(new URL(a.url, origin))).status, 503); assert.equal((await fetch(new URL(b.url, origin))).status, 200);
    await page.getByRole("button", { name: "Connection actions for RustFS A", exact: true }).click(); await page.getByRole("menuitem", { name: "Restore connection", exact: true }).click(); await page.getByText("Connection state updated.", { exact: true }).waitFor(); assert.equal(hash(Buffer.from(await (await fetch(new URL(a.url, origin))).arrayBuffer())), hash(red));
  });
  await check("rendered configuration and public MF metadata contain none of the storage credential values", async () => {
    const configuration = JSON.stringify(await bff("storage/configuration")), html = await (await context.request.get(origin + "/storage")).text(), manifest = await (await fetch(siteOrigin + "/mf/content/mf-manifest.json")).text();
    for (const value of [storageCredentials.accessKeyId, storageCredentials.secretAccessKey]) assert(!configuration.includes(value) && !html.includes(value) && !manifest.includes(value));
  });
  await writeFile(join(artifacts, "checks.json"), JSON.stringify({ passed: true, checks, production, backend: "real Core, Local and RustFS 1.0.1; actual Portal/Mosaic Site MF composition" }, null, 2));
}
