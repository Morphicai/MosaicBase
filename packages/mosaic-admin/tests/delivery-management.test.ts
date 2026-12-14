import assert from "node:assert/strict";
import { test } from "node:test";
import { deployManagement } from "../src/lib/deploy-management";
import { repositoryManagement, repositoryOnboardingEnrollment, repositoryOnboardingHandoff } from "../src/lib/repository-management";
import { clearRegisterDraft, readRegisterDraft, releaseSourcesRedirect, safeReturnTo, saveRegisterDraft } from "../src/lib/delivery-workspace";
import zh from "../src/lib/messages/zh-CN.json";
import en from "../src/lib/messages/en-US.json";

const origin = "https://admin.example.test";
const read = { perms: ["platform:deploy:read"] };
const write = { perms: ["platform:deploy:write"] };
const admin = { perms: ["*"], type: 0 };
const token = "fixture-token";
const repository = "168b9320-fca4-4b4c-af20-b104af10aa47";

function request(path: string, method: string, body?: unknown, requestOrigin = origin) {
  return new Request(origin + "/api/" + path, {
    method, headers: { Origin: requestOrigin, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("renames a Target and forwards only the validated name", async t => {
  const route = "deploy/targets/3";
  const target = { targetId: "3", name: "renamed", driverKey: "coolify-api", baseUrl: "https://coolify.example.test", credentialRef: "deploy-targets/TOKEN_RENAMED", state: "active", lastProbeOk: true };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data: target }));
  await assert.rejects(deployManagement(request(route, "PATCH", { name: "renamed" }), route, read, token, origin), { kind: "forbidden" });
  await assert.rejects(deployManagement(request(route, "PATCH", { name: "renamed" }, "https://other.example.test"), route, write, token, origin), { kind: "forbidden" });
  await assert.rejects(deployManagement(request(route, "PATCH", { name: "Invalid Name" }), route, write, token, origin), { kind: "validation" });
  assert.equal(mock.mock.callCount(), 0);
  const response = await deployManagement(request(route, "PATCH", { name: "renamed", baseUrl: "https://attacker.invalid" }), route, write, token, origin);
  assert.equal((await response.json() as { name: string }).name, "renamed");
  const [url, init] = mock.mock.calls[0].arguments;
  assert.match(String(url), /\/system\/deploy\/targets\/3$/);
  assert.equal((init as RequestInit).method, "PATCH");
  assert.deepEqual(JSON.parse(String((init as RequestInit).body)), { name: "renamed" });
});

test("sets and clears the application display name without accepting other application fields", async t => {
  const route = "deploy/apps/4/display-name";
  const data = { appId: "4", name: "sample", displayName: "Sample App", displayNameSource: "override", codeSourceId: "9",
    repoRef: "git@invalid:org/sample.git", manifest: { name: "sample", displayName: "Declared" }, manifestDigest: "a".repeat(64) };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data }));
  const response = await deployManagement(request(route, "PATCH", { displayName: "Sample App", name: "attacker" }), route, write, token, origin);
  assert.deepEqual(await response.json(), { ...data, serviceScope: null, hasDeployKey: false, deployKeyPublic: null, envOverrides: null, createdAt: "" });
  assert.deepEqual(JSON.parse(String((mock.mock.calls[0].arguments[1] as RequestInit).body)), { displayName: "Sample App" });
  await deployManagement(request(route, "PATCH", { displayName: null }), route, write, token, origin);
  assert.deepEqual(JSON.parse(String((mock.mock.calls[1].arguments[1] as RequestInit).body)), { displayName: null });
  await assert.rejects(deployManagement(request(route, "PATCH", { displayName: 42 }), route, write, token, origin), { kind: "validation" });
  assert.match(String(mock.mock.calls[0].arguments[0]), /\/system\/deploy\/apps\/4\/display-name$/);
});

test("syncs a managed declaration only with a full commit SHA and the current digest, while YAML sync stays available", async t => {
  const route = "deploy/apps/4/manifest/sync";
  const synced = { appId: "4", name: "sample", manifestDigest: "b".repeat(64), commitSha: "c".repeat(40) };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data: synced }));
  await assert.rejects(deployManagement(request(route, "POST", { expectedCommitSha: "abc", expectedManifestDigest: "a".repeat(64) }), route, write, token, origin), { kind: "validation" });
  await assert.rejects(deployManagement(request(route, "POST", { expectedCommitSha: "c".repeat(40), expectedManifestDigest: "short" }), route, write, token, origin), { kind: "validation" });
  assert.equal(mock.mock.callCount(), 0);
  const response = await deployManagement(request(route, "POST", { expectedCommitSha: "c".repeat(40), expectedManifestDigest: "a".repeat(64) }), route, write, token, origin);
  assert.deepEqual(await response.json(), synced);
  assert.equal((mock.mock.calls[0].arguments[1] as RequestInit).method, "POST");
  await deployManagement(request("deploy/apps/4/manifest", "PUT", { manifestYaml: "name: sample" }), "deploy/apps/4/manifest", write, token, origin);
  assert.match(String(mock.mock.calls[1].arguments[0]), /\/system\/deploy\/apps\/4\/manifest$/);
});

test("repository preview returns the declaration digest beside the commit for the deploy pre-check", async t => {
  const route = "deploy/apps/from-repository/preview";
  const data = { commitSha: "c".repeat(40), manifestDigest: "d".repeat(64), manifest: { name: "sample" }, domainConflicts: [], manifestYaml: "name: sample" };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data }));
  const response = await deployManagement(request(route, "POST", { repositoryId: repository, branch: "main" }), route, write, token, origin);
  assert.deepEqual(await response.json(), data);
});

test("deploy forwards the reviewed commit and stable command id", async t => {
  const route = "deploy/apps/4/deploy";
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 500, message: "fixture" }, { status: 500 }));
  const body = { envName: "default", targetId: "1", manifestDigest: "a".repeat(64), expectedCommitSha: "b".repeat(40), clientCommandId: repository };
  await assert.rejects(deployManagement(request(route, "POST", { ...body, expectedCommitSha: "short" }), route, read, token, origin), { kind: "validation" });
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(deployManagement(request(route, "POST", body), route, read, token, origin));
  assert.deepEqual(JSON.parse(String((mock.mock.calls[0].arguments[1] as RequestInit).body)), body);
});

test("edits a manual release source in place and keeps managed sources out of this route", async t => {
  const route = "deploy/code-sources/7";
  const source = { codeSourceId: "7", name: "sample", kind: "git-url", config: { releaseAddress: "https://git.example.com/org/sample.git" }, credentialRef: null, createdAt: "2026-12-13T00:00:00.000Z" };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data: source }));
  await assert.rejects(deployManagement(request(route, "PATCH", { name: "sample" }), route, read, token, origin), { kind: "forbidden" });
  const response = await deployManagement(request(route, "PATCH", { name: "sample", address: "https://git.example.com/org/sample.git", kind: "image" }), route, write, token, origin);
  assert.deepEqual(await response.json(), { codeSourceId: "7", name: "sample", kind: "git-url", config: source.config, credentialRef: null, createdAt: source.createdAt });
  assert.deepEqual(JSON.parse(String((mock.mock.calls[0].arguments[1] as RequestInit).body)), { name: "sample", address: "https://git.example.com/org/sample.git" });
});

test("pull grants are managed only through the repository routes used by both the repository page and the deploy dialog", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data: { state: "registered" } }));
  await assert.rejects(deployManagement(request("deploy/apps/4/grants", "POST", { targetId: "1" }), "deploy/apps/4/grants", write, token, origin), { kind: "notFound" });
  await assert.rejects(deployManagement(request("deploy/apps/4/pull-access", "DELETE"), "deploy/apps/4/pull-access", write, token, origin), { kind: "notFound" });
  assert.equal(mock.mock.callCount(), 0);
  const route = "deploy/repositories/" + repository + "/grants";
  await repositoryManagement(request(route, "POST", { targetId: "1" }), route, write, token, origin);
  assert.match(String(mock.mock.calls[0].arguments[0]), /\/system\/deploy\/repositories\/168b9320-fca4-4b4c-af20-b104af10aa47\/grants$/);
  await repositoryManagement(request(route + "/" + repository, "DELETE"), route + "/" + repository, write, token, origin);
  assert.equal((mock.mock.calls[1].arguments[1] as RequestInit).method, "DELETE");
  assert.match(String(mock.mock.calls[1].arguments[0]), /\/grants\/168b9320-fca4-4b4c-af20-b104af10aa47$/);
});

test("connection edits forward the namespace scope only for the super administrator and drop unknown fields", async t => {
  const route = "deploy/repositories/connections/" + repository;
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data: { id: repository, enabled: true } }));
  await assert.rejects(repositoryManagement(request(route, "PATCH", { namespaces: ["team"] }), route, { perms: ["*"], type: 1 }, token, origin), { kind: "forbidden" });
  await assert.rejects(repositoryManagement(request(route, "PATCH", { namespaces: ["team"], credentialRef: "attacker" }, "https://other.example.test"), route, admin, token, origin), { kind: "forbidden" });
  assert.equal(mock.mock.callCount(), 0);
  await repositoryManagement(request(route, "PATCH", { operatorIds: ["2"], namespaces: ["team"], credentialRef: "attacker" }), route, admin, token, origin);
  assert.deepEqual(JSON.parse(String((mock.mock.calls[0].arguments[1] as RequestInit).body)), { operatorIds: ["2"], namespaces: ["team"] });
});

test("the former release sources address guides into the manual source mode of registration", () => {
  assert.equal(releaseSourcesRedirect({ view: "connections" }), "/repositories");
  assert.equal(releaseSourcesRedirect({}), "/deployments?register=manual&sources=1");
  assert.equal(releaseSourcesRedirect({ add: "1" }), "/deployments?register=manual&sources=1&add=1");
  assert.equal(releaseSourcesRedirect({ source: "7" }), "/deployments?register=manual&sources=1&source=7");
  assert.equal(releaseSourcesRedirect({ source: "abc", add: ["1"] }), "/deployments?register=manual&sources=1");
});

test("only an in-app path is accepted as a return address", () => {
  assert.equal(safeReturnTo("/deployments?register=1"), "/deployments?register=1");
  for (const value of ["//evil.example.test", "https://evil.example.test", "/deploy ments", "/x\\y", undefined])
    assert.equal(safeReturnTo(value), undefined);
  assert.equal(safeReturnTo(["/deployments"]), undefined);
});

test("the registration draft keeps only a recent repository choice and never the declaration", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); } };
  assert.equal(readRegisterDraft(storage), null);
  saveRegisterDraft({ repositoryId: repository, branch: "main" }, storage);
  assert.deepEqual(readRegisterDraft(storage), { repositoryId: repository, branch: "main" });
  assert.equal(JSON.parse(store.get("mosaic-register-draft")!).manifestYaml, undefined);
  store.set("mosaic-register-draft", JSON.stringify({ repositoryId: "not-a-repository", at: Date.now() }));
  assert.equal(readRegisterDraft(storage), null);
  store.set("mosaic-register-draft", "{not json");
  assert.equal(readRegisterDraft(storage), null);
  saveRegisterDraft({ repositoryId: repository }, storage);
  assert.deepEqual(readRegisterDraft(storage), { repositoryId: repository });
  assert.equal(readRegisterDraft(storage, Date.now() + 3_600_001), null);
  clearRegisterDraft(storage);
  assert.equal(readRegisterDraft(storage), null);
});

test("both languages name application management and keep the release sources menu item retired", () => {
  assert.equal(zh.workspaceNav.items.deployments, "应用管理");
  assert.equal(zh.deployUi.deployments.title, "应用管理");
  assert.equal(en.workspaceNav.items.deployments, "Applications");
  assert.equal(en.deployUi.deployments.title, "Applications");
  assert.equal("releaseSources" in zh.workspaceNav.items, false);
  assert.equal("releaseSources" in en.workspaceNav.items, false);
  for (const key of ["manageSources", "manageSource", "editSource", "declarationChanged", "syncAndDeploy", "syncedDeployPending", "connectGuidance", "tipCommit"])
    assert.ok(zh.deployUi.delivery[key] && en.deployUi.delivery[key], key);
  for (const key of ["displayName", "displayNameTitle", "displayNameReset"])
    assert.ok(zh.deployUi.apps[key] && en.deployUi.apps[key], key);
  assert.ok(zh.deployUi.targets.renameTitle && en.deployUi.targets.renameTitle);
  assert.ok(zh.repositoryUi.returnToRegister && en.repositoryUi.returnToRegister);
});

test("the GitHub App handoff page is limited to the bootstrap super administrator and only posts the manifest to github.com", async t => {
  const route = "deploy/onboarding/github-manifest/" + "s".repeat(43);
  const state = "c".repeat(43);
  const data = { creationUrl: "https://github.com/organizations/acme/settings/apps/new?state=" + state, manifest: { name: "Mosaic acme", setup_url: "https://site.example.test/api/setup?state=x" } };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data }));
  await assert.rejects(repositoryOnboardingHandoff(request(route, "GET"), route, { perms: ["*"], type: 1 }, token), { kind: "forbidden" });
  await assert.rejects(repositoryOnboardingHandoff(request(route, "GET"), route, { perms: ["platform:deploy:write"], type: 0 }, token), { kind: "forbidden" });
  await assert.rejects(repositoryOnboardingHandoff(request(route, "POST", {}), route, admin, token), { kind: "notFound" });
  assert.equal(mock.mock.callCount(), 0);
  const response = await repositoryOnboardingHandoff(request(route, "GET"), route, admin, token);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes(`action="${data.creationUrl}"`) && html.includes(`value="{&quot;name&quot;:&quot;Mosaic acme&quot;`));
  assert.match(String(response.headers.get("content-security-policy")), /^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/]{43}='; form-action https:\/\/github\.com; base-uri 'none'; frame-ancestors 'none'$/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(String(mock.mock.calls[0].arguments[0]), /\/system\/deploy\/repositories\/github\/manifest\/s{43}$/);
  mock.mock.mockImplementation(async () => Response.json({ code: 200, data: { ...data, creationUrl: "https://evil.example.test/organizations/acme/settings/apps/new?state=" + state } }));
  assert.equal((await repositoryOnboardingHandoff(request(route, "GET"), route, admin, token)).status, 502);
});

test("the repository credential enrollment link relays the one-time form and passes the expired page through", async t => {
  const ticket = "k".repeat(43);
  const route = "deploy/repository-credentials/" + ticket;
  const mock = t.mock.method(globalThis, "fetch", async (_url, init?: RequestInit) => new Response("<form></form>", { status: init?.method === "POST" ? 500 : 200,
    headers: { "Content-Type": "text/html", "Content-Security-Policy": "default-src *; style-src 'sha256-" + "a".repeat(43) + "='" } }));
  await assert.rejects(repositoryOnboardingEnrollment(request(route, "GET"), route, write, token, origin), { kind: "forbidden" });
  await assert.rejects(repositoryOnboardingEnrollment(request(route, "GET"), route, { type: 0, perms: [] }, token, origin), { kind: "forbidden" });
  assert.equal(mock.mock.callCount(), 0);
  const form = await repositoryOnboardingEnrollment(request(route, "GET"), route, admin, token, origin);
  assert.equal(await form.text(), "<form></form>");
  assert.match(String(mock.mock.calls[0].arguments[0]), /\/system\/deploy\/repository-credentials\/k{43}$/);
  mock.mock.mockImplementation(async () => new Response("<h1>expired</h1>", { status: 410, headers: { "Content-Type": "text/html" } }));
  const expired = await repositoryOnboardingEnrollment(request(route, "GET"), route, admin, token, origin);
  assert.equal(expired.status, 410);
  assert.equal(await expired.text(), "<h1>expired</h1>");
});
