import assert from "node:assert/strict";
import { fork, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { provisionReferenceSite } from "../../../scripts/lib/reference-site-fixture.mjs";
import { runConfigurationBrowserCases } from "./configuration-browser-cases.mjs";
import { runSiteAcceptance } from "./site-acceptance.mjs";
import { runSiteMfSafetyCases } from "./site-mf-safety-browser-cases.mjs";
import { runI18nAcceptance } from "./i18n-acceptance.mjs";
import { runContentSafetyCases } from "./content-safety-browser-cases.mjs";
import { runStorageBrowserCases } from "./storage-browser-cases.mjs";

const root = resolve(import.meta.dirname, "../../.."), adminSource = join(root, "packages/mosaic-admin"), apiSource = join(root, "packages/optimus-api");
const requireAdmin = createRequire(join(adminSource, "package.json")), requireCore = createRequire(join(apiSource, "package.json"));
const { chromium } = requireAdmin("@playwright/test");
const { TEST_ADMIN_ACCOUNT: account, TEST_ADMIN_PASSWORD: password } = requireCore("./dist/src/shared/testing/credentials.js");
const safeEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const artifacts = await mkdtemp(join(tmpdir(), "mosaic-storage-ui-")), stage = join(root, "packages/.dev/mosaic-storage-" + randomUUID());
const encryptionKey = randomBytes(32).toString("base64"), pending = new Map(), browserErrors = [];
const internalSecret = randomBytes(32).toString("hex"), previewSecret = randomBytes(32).toString("hex"), identifierKey = randomBytes(32).toString("base64");
const inspectOnly = process.argv.includes("--inspect"), production = process.argv.includes("--production");
const contentOnly = process.argv.includes("--content");
const siteMfOnly = process.argv.includes("--site-mf");
const configurationOnly = process.argv.includes("--configuration") || siteMfOnly;
const rustfsName = "mosaic-storage-ui-" + process.pid, rustfsVolume = rustfsName + "-data";
const storageCredentials = { accessKeyId: randomBytes(16).toString("hex"), secretAccessKey: randomBytes(32).toString("base64url") };
let core, admin, browser, page, origin, apiOrigin, endpoint, s3, portal, application, portalOrigin;
const additionalStages = [];
const freePort = () => new Promise(resolve => { const server = createServer(); server.listen(0, "127.0.0.1", () => { const port = server.address().port; server.close(() => resolve(port)); }); });
function command(action) { return new Promise((yes, no) => { const id = randomUUID(), timer = setTimeout(() => { pending.delete(id); no(new Error("Isolated UI fixture command timed out")); }, 30000); pending.set(id, { yes, no, timer }); core.send({ id, ...action }); }); }
function docker(args, options = {}) { const result = spawnSync("docker", args, { encoding: "utf8", ...options }); if (result.error || result.status !== 0) throw new Error("Isolated storage Docker command failed"); return result.stdout.trim(); }
async function startRustfs() {
  docker(["volume", "create", rustfsVolume]);
  docker(["run", "-d", "--pull=never", "--name", rustfsName, "-e", "RUSTFS_ACCESS_KEY", "-e", "RUSTFS_SECRET_KEY", "-v", rustfsVolume + ":/data", "-p", "127.0.0.1::9000", "mosaic-base-rustfs:acceptance"], { env: { ...safeEnv, RUSTFS_ACCESS_KEY: storageCredentials.accessKeyId, RUSTFS_SECRET_KEY: storageCredentials.secretAccessKey } });
  endpoint = "http://127.0.0.1:" + docker(["port", rustfsName, "9000/tcp"]).split(":").at(-1);
  let ready = false; for (let count = 0; count < 100; count++) { try { if ((await fetch(endpoint + "/health", { signal: AbortSignal.timeout(2000) })).ok) { ready = true; break; } } catch {} await pause(300); }
  assert(ready, "isolated RustFS is healthy");
  const { S3Client, CreateBucketCommand } = requireCore("@aws-sdk/client-s3");
  s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: storageCredentials, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  for (const Bucket of ["mosaic-ui-a", "mosaic-ui-a-thumbnails", "mosaic-ui-b"]) await s3.send(new CreateBucketCommand({ Bucket }));
}
async function startCore() {
  const port = await new Promise((yes, no) => {
    const timer = setTimeout(() => no(new Error("Isolated UI Core startup timed out")), 60000);
    core = fork(join(root, "examples/mosaic-shell/scripts/isolated-core.cjs"), [], { cwd: apiSource, detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"], env: { ...safeEnv, OPTIMUS_INTERNAL_CALL_SECRET: internalSecret, MOSAIC_PREVIEW_SECRET: previewSecret, AUTH_IDENTIFIER_LOOKUP_KEY: identifierKey, SITE_PUBLIC_URL: portalOrigin, MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY: encryptionKey, MOSAIC_STORAGE_ALLOWED_ENDPOINTS: JSON.stringify(endpoint ? [endpoint] : []) } });
    core.on("message", message => {
      if (message.type === "ready") { clearTimeout(timer); yes(message.port); }
      else if (message.type === "failure") { clearTimeout(timer); no(new Error("Isolated UI Core failed: " + message.error)); }
      else if (pending.has(message.id)) { const item = pending.get(message.id); pending.delete(message.id); clearTimeout(item.timer); message.ok ? item.yes(message.data) : item.no(new Error("Isolated UI fixture command failed")); }
    });
    core.once("exit", () => { clearTimeout(timer); no(new Error("Isolated UI Core exited")); });
  });
  apiOrigin = `http://127.0.0.1:${port}`;
  const setup = await fetch(apiOrigin + "/api/setup/initialize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account, password, siteName: "Mosaic storage acceptance" }) });
  assert.equal(setup.status, 201);
}
async function startAdmin() {
  await mkdir(stage, { recursive: true });
  // Next auto-loads app-directory env files. Stage only known source files, never .env or experience output.
  for (const name of ["src", "public", "package.json", "tsconfig.json", "next-env.d.ts", "next.config.ts", "postcss.config.mjs"]) await cp(join(adminSource, name), join(stage, name), { recursive: true, filter: file => !basename(file).startsWith(".env") });
  await symlink(join(adminSource, "node_modules"), join(stage, "node_modules"), "dir");
  origin = `http://127.0.0.1:${await freePort()}`;
  const environment = { ...safeEnv, NODE_ENV: production ? "production" : "development", MOSAIC_API_URL: apiOrigin + "/api", MOSAIC_ADMIN_PUBLIC_URL: origin, MOSAIC_PORTAL_PUBLIC_URL: portalOrigin, MOSAIC_PREVIEW_SECRET: previewSecret };
  if (production) await buildNext(stage, environment, "admin");
  admin = spawn(process.execPath, [requireAdmin.resolve("next/dist/bin/next"), production ? "start" : "dev", ...(production ? [] : ["--webpack"]), "--hostname", "127.0.0.1", "--port", new URL(origin).port], { cwd: stage, detached: true, stdio: ["ignore", "pipe", "pipe"], env: environment });
  let output = ""; admin.stdout.on("data", data => { output += data; }); admin.stderr.on("data", data => { output += data; });
  for (let count = 0; count < 100; count++) {
    if (admin.exitCode !== null) throw new Error("Isolated administration exited");
    try { if ((await fetch(origin + "/api/health", { signal: AbortSignal.timeout(3000) })).ok) return; } catch {}
    await pause(300);
  }
  await writeFile(join(artifacts, "admin-startup.log"), output.replaceAll(encryptionKey, "[REDACTED]"), { mode: 0o600 });
  throw new Error("Isolated administration did not become ready");
}
function redact(value) { for (const secret of [encryptionKey, storageCredentials.accessKeyId, storageCredentials.secretAccessKey, internalSecret, previewSecret, identifierKey, application?.environment.MOSAIC_SERVICE_IDENTITY_SECRET].filter(Boolean)) value = value.replaceAll(secret, "[REDACTED]"); return value; }
async function buildNext(directory, environment, name) {
  const child = spawn(process.execPath, [requireAdmin.resolve("next/dist/bin/next"), "build", "--webpack"], { cwd: directory, detached: true, env: environment, stdio: ["ignore", "pipe", "pipe"] });
  let output = ""; child.stdout.on("data", data => { output += data; }); child.stderr.on("data", data => { output += data; });
  const [code] = await once(child, "exit"); await writeFile(join(artifacts, name + "-build.log"), redact(output), { mode: 0o600 });
  assert.equal(code, 0, name + " isolated production build must pass");
}
async function startSite(token) {
  portalOrigin ||= `http://127.0.0.1:${await freePort()}`;
  application = await provisionReferenceSite({ apiUrl: apiOrigin + "/api", token, origin: portalOrigin, getIdentity: serviceKey => command({ action: "service-identity", serviceKey }) });
  const consumerStage = stage + "-consumer", siteStage = join(consumerStage, "packages/mosaic-site"), portalStage = join(consumerStage, "packages/optimus-next"), source = join(root, "packages/mosaic-site"), portalSource = join(root, "packages/optimus-next");
  additionalStages.push(consumerStage); await mkdir(siteStage, { recursive: true });
  // Preserve the reference site's repository-relative, compiled developer examples.
  await cp(join(root, "examples/auth-provider-custom-ui"), join(consumerStage, "examples/auth-provider-custom-ui"), { recursive: true, filter: file => !basename(file).startsWith(".env") && basename(file) !== "node_modules" });
  await symlink(join(source, "node_modules"), join(consumerStage, "examples/auth-provider-custom-ui/node_modules"), "dir");
  for (const name of ["src", "package.json"]) await cp(join(root, "packages/auth-ui", name), join(consumerStage, "packages/auth-ui", name), { recursive: true });
  await symlink(join(root, "packages/auth-ui/node_modules"), join(consumerStage, "packages/auth-ui/node_modules"), "dir");
  for (const name of ["src", "test", "public", "package.json", "tsconfig.json", "next-env.d.ts", "next.config.ts", "postcss.config.mjs"]) await cp(join(source, name), join(siteStage, name), { recursive: true, filter: file => !basename(file).startsWith(".env") });
  await symlink(join(source, "node_modules"), join(siteStage, "node_modules"), "dir");
  await rm(join(siteStage, "public/mf"), { recursive: true, force: true });
  for (const [producer, pkg] of [["shell", "shell"], ["content", "client-sdk"], ["auth", "auth-sdk"]]) await cp(join(root, "packages", pkg, "dist/mf/browser"), join(siteStage, "public/mf", producer), { recursive: true });
  const environment = { ...safeEnv, ...application.environment, OPTIMUS_INTERNAL_CALL_SECRET: internalSecret, NODE_ENV: "production", PORT: new URL(portalOrigin).port, MOSAIC_LISTEN_HOST: "127.0.0.1" };
  await buildNext(siteStage, environment, "site");
  await mkdir(join(portalStage, "node_modules/@mosaic-base"), { recursive: true });
  for (const name of ["dist", "package.json"]) await cp(join(portalSource, name), join(portalStage, name), { recursive: true });
  for (const entry of await readdir(join(portalSource, "node_modules"))) if (entry !== "@mosaic-base") await symlink(join(portalSource, "node_modules", entry), join(portalStage, "node_modules", entry), "dir");
  for (const entry of await readdir(join(portalSource, "node_modules/@mosaic-base"))) await symlink(entry === "reference-site" ? siteStage : join(portalSource, "node_modules/@mosaic-base", entry), join(portalStage, "node_modules/@mosaic-base", entry), "dir");
  portal = spawn(process.execPath, [join(portalStage, "dist/main.js")], { cwd: siteStage, detached: true, env: environment, stdio: ["ignore", "pipe", "pipe"] });
  let output = ""; portal.stdout.on("data", data => { output += data; }); portal.stderr.on("data", data => { output += data; });
  for (let count = 0; count < 100; count++) { if (portal.exitCode !== null) break; try { if ((await fetch(portalOrigin + "/api/health", { signal: AbortSignal.timeout(3000) })).ok) return portalOrigin; } catch {} await pause(300); }
  await writeFile(join(artifacts, "portal-startup.log"), redact(output), { mode: 0o600 }); throw new Error("Reference Portal must become healthy");
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  await new Promise(resolve => {
    const timer = setTimeout(() => { if (child.exitCode === null && !child.signalCode) { try { process.kill(-child.pid, "SIGKILL"); } catch {} } resolve(); }, 10000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
    try { process.kill(-child.pid, "SIGTERM"); } catch { clearTimeout(timer); resolve(); }
  });
}

try {
  if (!inspectOnly && !contentOnly && !configurationOnly) await startRustfs();
  portalOrigin = `http://127.0.0.1:${await freePort()}`;
  await startCore(); await startAdmin();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); page = await context.newPage();
  page.on("pageerror", error => browserErrors.push(error.message.replaceAll(encryptionKey, "[REDACTED]")));
  await context.request.post(origin + "/api/preferences", { headers: { Origin: origin }, data: { locale: "en-US" } });
  await page.goto(origin + "/login");
  await page.getByLabel("Account", { exact: true }).fill(account); await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click(); await page.waitForURL(origin + "/");
  const previousDocument = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole("link", { name: "Storage", exact: true }).click();
  await page.getByRole("heading", { name: "Storage", level: 2, exact: true }).waitFor();
  await page.waitForFunction(() => !document.documentElement.inert && location.pathname === "/storage" && !("__harness_fe_client__" in window));
  if (!production) assert.notEqual(await page.evaluate(() => performance.timeOrigin), previousDocument);
  await page.evaluate(() => document.fonts.ready);
  if (inspectOnly) console.log((await page.locator("main").ariaSnapshot()).slice(0, 5500));
  await page.screenshot({ path: join(artifacts, "storage-initial-light.png"), fullPage: true });
  if (configurationOnly) {
    const checks = [];
    const check = async (name, verify) => { await verify(); checks.push(name); console.log("PASS " + name); };
    const chooseLanguage = async (target, locale) => {
      if (await target.locator("html").getAttribute("lang") === locale) return;
      await target.getByRole("combobox", { name: /Interface language|界面语言/ }).click();
      const [response] = await Promise.all([target.waitForResponse(value => value.url().endsWith("/api/preferences") && value.request().method() === "POST"), target.getByRole("option", { name: locale === "en-US" ? "English" : "简体中文", exact: true }).click()]);
      assert.equal(response.status(), 200); await target.waitForFunction(locale => document.documentElement.lang === locale, locale);
    };
    if (inspectOnly) {
      const created = await context.request.post(origin + "/api/i18n/entries", { headers: { Origin: origin }, data: { namespace: "portal", key: "blog.searchPlaceholder", translations: { "zh-CN": "Old source", "en-US": "Old target" } } });
      assert.equal(created.status(), 200); const entry = await created.json();
      await page.goto(origin + "/i18n?namespace=portal"); await page.getByRole("button", { name: "Import", exact: true }).click();
      await page.getByRole("dialog").getByLabel("JSON", { exact: true }).fill(JSON.stringify({ namespace: "portal", entries: { "blog.searchPlaceholder": { translations: { "zh-CN": "New source" } } } }));
      await page.getByRole("dialog").getByRole("combobox", { name: "Import mode", exact: true }).click(); await page.getByRole("option", { name: "Replace matching keys", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Preview changes", exact: true }).click(); await page.getByRole("dialog").getByRole("button", { name: "Confirm import", exact: true }).waitFor();
      console.log((await page.getByRole("dialog").ariaSnapshot()).slice(0, 6000));
      await page.screenshot({ path: join(artifacts, "configuration-preview-inspect.png"), fullPage: true });
      await context.request.put(origin + "/api/i18n/entries/" + entry.id, { headers: { Origin: origin }, data: { expectedRevision: entry.rowRevision, remark: "Other operator" } });
      await page.getByRole("dialog").getByRole("button", { name: "Confirm import", exact: true }).click(); await page.getByRole("dialog").getByRole("alert").waitFor();
      console.log((await page.getByRole("dialog").ariaSnapshot()).slice(0, 4000));
      await page.screenshot({ path: join(artifacts, "configuration-stale-inspect.png"), fullPage: true });
      await page.keyboard.press("Escape"); await page.reload();
      const current = await (await context.request.get(origin + "/api/i18n/entries/" + entry.id)).json();
      await page.getByRole("button", { name: "Edit", exact: true }).click(); await page.getByRole("dialog").getByLabel("en-US", { exact: true }).fill("Retained local input");
      await context.request.put(origin + "/api/i18n/entries/" + entry.id, { headers: { Origin: origin }, data: { expectedRevision: current.rowRevision, translations: { "zh-CN": "Old source", "en-US": "New server input" } } });
      await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click(); await page.getByRole("dialog").getByRole("button", { name: "Review latest values", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Use server version", exact: true }).waitFor();
      console.log((await page.getByRole("dialog").ariaSnapshot()).slice(0, 6000));
      await page.screenshot({ path: join(artifacts, "configuration-entry-inspect.png"), fullPage: true });
      await page.keyboard.press("Escape"); await page.goto(origin + "/site");
      console.log((await page.locator("main").ariaSnapshot()).slice(0,6000));
      await page.getByRole("tab",{name:"Language",exact:true}).click();
      await page.getByRole("checkbox",{name:"English",exact:true}).uncheck();
      await page.getByRole("button",{name:"Save all",exact:true}).click();
      await page.getByRole("dialog").getByRole("button",{name:"Confirm and save",exact:true}).waitFor();
      console.log((await page.getByRole("dialog").ariaSnapshot()).slice(0,6000));
      await page.screenshot({path:join(artifacts,"site-language-inspect.png"),fullPage:true});
      await page.keyboard.press("Escape"); await page.goto(origin + "/services");
      await page.getByRole("tab",{name:"MF & applications",exact:true}).click();
      await page.getByRole("button",{name:"Register MF module",exact:true}).click();
      console.log((await page.getByRole("dialog").ariaSnapshot()).slice(0,6000));
      await page.screenshot({path:join(artifacts,"mf-module-inspect.png"),fullPage:true});

    } else {
      const signedIn = await (await fetch(apiOrigin + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account, password }) })).json();
      await startSite(signedIn.data.accessToken);
      if (siteMfOnly) await command({action:"prepare"});
      else {
        await runI18nAcceptance({ page, browser, origin, portalOrigin, apiPort: Number(new URL(apiOrigin).port), root, artifacts, password, check, chooseLanguage, command });
        await runConfigurationBrowserCases({ page, context, browser, origin, portalOrigin, apiOrigin, root, artifacts, password, command, check, chooseLanguage });
      }
      await runSiteAcceptance({page,browser,origin,portalOrigin,apiPort:Number(new URL(apiOrigin).port),root,artifacts,password,command,check,chooseLanguage,prepared:true});
      await runSiteMfSafetyCases({page,context,browser,origin,portalOrigin,apiOrigin,root,artifacts,password,command,check,chooseLanguage});
      await writeFile(join(artifacts, "configuration-checks.json"), JSON.stringify({ checks, production, siteMfOnly, scope: siteMfOnly ? "owned Core/Admin/Portal/Site and selected MF; site and module/application controls" : "owned Core/Admin/Portal/Site and selected MF; words, site and module/application controls" }, null, 2), { mode: 0o600 });
    }
  } else if (contentOnly && !inspectOnly) {
    await runContentSafetyCases({ page, context, browser, origin, apiOrigin, command, startSite, artifacts, root, account, password });
  } else if (contentOnly) {
    const checks = [];
    const check = async (name, verify) => { await verify(); checks.push(name); console.log("PASS " + name); };
    const send = async (path, method, data) => { const response = await context.request.fetch(origin + "/api/" + path, { method, headers: { Origin: origin }, data }); assert(response.ok(), "Content fixture command must pass"); return response.json(); };
    const original = await send("articles", "POST", { commandId: randomUUID(), title: "Original title", slug: "content-conflict", language: "en-US", categoryId: 1, content: "<p>Original body</p>" });
    await page.goto(origin + "/articles/editor/" + original.id);
    await page.getByLabel("Title", { exact: true }).fill("My retained title");
    await send("articles/" + original.id, "PUT", { commandId: randomUUID(), expectedRevision: original.editRevision, title: "Other editor title", content: "<p>Other editor body</p>" });
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await page.getByRole("button", { name: "Compare latest content", exact: true }).waitFor();
    console.log((await page.locator("main").ariaSnapshot()).slice(0, 6000));
    await page.screenshot({ path: join(artifacts, "content-conflict-inspect.png"), fullPage: true });
    await page.getByRole("button", { name: "Compare latest content", exact: true }).click();
    console.log((await page.getByRole("dialog").ariaSnapshot()).slice(0, 4000));
    await page.screenshot({ path: join(artifacts, "content-compare-inspect.png"), fullPage: true });
  } else if (!inspectOnly) {
    await runStorageBrowserCases({ page, context, browser, origin, apiOrigin, command, startSite, endpoint, storageCredentials, artifacts, root, password, production });
  } else {
  // Exploratory selectors confirmed with the rendered DOM on 2026-10-19.
  await page.getByRole("button", { name: "Add connection", exact: true }).click();
  await page.getByRole("dialog").getByRole("combobox", { name: "Provider", exact: true }).click();
  await page.getByRole("option", { name: "RustFS", exact: true }).click();
  console.log((await page.getByRole("dialog").ariaSnapshot()).slice(0, 4200));
  await page.screenshot({ path: join(artifacts, "storage-create-remote.png"), fullPage: true });
  }
  assert(!(await page.content()).includes(encryptionKey));
  assert.equal(browserErrors.length, 0, "No browser runtime error is expected");
  console.log(JSON.stringify({ passed: true, inspected: inspectOnly, production, artifacts, source: "isolated current source without dotenv files", harness: "sensitive workspace starts a fresh document without browser capture" }));
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: join(artifacts, "failure.png"), fullPage: true }).catch(() => {});
    const controls = await page.locator("button,[role=tab],label").evaluateAll(elements => elements.map(element => ({ tag: element.tagName, role: element.getAttribute("role"), label: element.getAttribute("aria-label"), text: element.textContent?.trim().slice(0, 180) }))).catch(() => []);
    await writeFile(join(artifacts, "failure-controls.json"), redact(JSON.stringify(controls, null, 2)), { mode: 0o600 });
  }
  console.log(JSON.stringify({ passed: false, artifacts }));
  throw error;
} finally {
  await browser?.close(); await stop(admin); await stop(portal); await application?.close();
  if (core?.connected) { try { await command({ action: "stop" }); } catch {} }
  await stop(core); for (const directory of [stage, ...additionalStages]) await rm(directory, { recursive: true, force: true });
  s3?.destroy(); if (!inspectOnly) { spawnSync("docker", ["rm", "-fv", rustfsName], { stdio: "ignore" }); spawnSync("docker", ["volume", "rm", rustfsVolume], { stdio: "ignore" }); }
  for (const item of pending.values()) clearTimeout(item.timer);
}
