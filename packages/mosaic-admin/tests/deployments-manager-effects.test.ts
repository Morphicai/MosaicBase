import assert from "node:assert/strict";
import { test } from "node:test";
import { installAdminDom, type AdminDom } from "./helpers/admin-dom";
import { resolveRegisterEntry, targetHealthState } from "../src/lib/delivery-workspace";

const REPO_A = "11111111-1111-4111-8111-111111111111";
const REPO_B = "22222222-2222-4222-8222-222222222222";
const permissions = ["platform:deploy:write", "deploy:prod:app-seven"];
const emptyInitial = { apps: [], deployments: [], targets: [], codeSources: [] };

type FetchHandler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

async function mount(dom: AdminDom, handler: FetchHandler, props: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchMock = async (url: unknown, init?: RequestInit) => {
    const text = String(url);
    calls.push({ url: text, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return handler(text, init);
  };
  Object.defineProperty(globalThis, "fetch", { value: fetchMock, configurable: true, writable: true });
  Object.defineProperty(dom.window, "fetch", { value: fetchMock, configurable: true, writable: true });
  const module = await import("../src/components/deployments-manager") as never as { DeploymentsManager?: unknown; default?: { DeploymentsManager?: unknown } };
  const DeploymentsManager = (module.DeploymentsManager ?? module.default?.DeploymentsManager) as { (props: unknown): unknown };
  await dom.render(dom.React.createElement(DeploymentsManager, { initial: emptyInitial, permissions, locale: "zh-CN", showHistory: false,
    declarations: null, portalLinks: {}, ...props }));
  await dom.settle();
  return calls;
}

const repositories = (ids: string[]) => ids.map(id => ({ id, path: `org/${id.slice(0, 4)}`, defaultBranch: "main", connectionName: "conn" }));
const branches = (names: string[]) => ({ items: names.map(name => ({ name, sha: name.repeat(40).slice(0, 40) })), nextPage: null });

function ok(value: unknown) { return new Response(JSON.stringify(value), { status: 200 }); }
function fail(code: string) { return new Response(JSON.stringify({ failureCode: code }), { status: 409 }); }
/** Core echoes the digest it computed the origin preview for; the Admin refuses a response bound to another digest. */
function originOk(init: RequestInit | undefined, domains: string[], origin: string | null = null) {
  const expected = (JSON.parse(String(init?.body ?? "{}")) as { expectedManifestDigest?: string }).expectedManifestDigest;
  return ok({ domains, origin, ...(expected ? { manifestDigest: expected } : {}) });
}

test("explicit register entry wins over a stale draft for another repository and never inherits its branch", async () => {
  const dom = await installAdminDom("http://localhost/deployments?register=" + REPO_B);
  try {
    dom.window.sessionStorage.setItem("mosaic-register-draft", JSON.stringify({ repositoryId: REPO_A, branch: "feature-a", at: Date.now() }));
    const calls = await mount(dom, url => {
      if (url.endsWith("/repositories?forRelease=1")) return ok(repositories([REPO_A, REPO_B]));
      if (url.includes(`/repositories/${REPO_B}/branches`)) return ok(branches(["main", "dev"]));
      if (url.includes(`/repositories/${REPO_A}/branches`)) return ok(branches(["main", "feature-a"]));
      return ok({});
    }, { registerRepository: REPO_B });
    // The explicit entry selected repository B; repository A was never touched.
    assert.ok(calls.some(call => call.url.includes(`/repositories/${REPO_B}/branches`)));
    assert.ok(!calls.some(call => call.url.includes(`/repositories/${REPO_A}/branches`)));
    // Repository B default branch (main) is selected, NOT the draft branch feature-a that belonged to A.
    assert.match(dom.text(), /org\/2222/);
    assert.match(dom.text(), /分支main/);
    assert.doesNotMatch(dom.text(), /feature-a/);
    // The draft was consumed, so a later plain registration does not resurrect repository A.
    assert.equal(dom.window.sessionStorage.getItem("mosaic-register-draft"), null);
  } finally { await dom.unmount(); }
});

test("draft restores repository + branch as one pair and the notice is visible in the dialog", async () => {
  const dom = await installAdminDom("http://localhost/deployments");
  try {
    dom.window.sessionStorage.setItem("mosaic-register-draft", JSON.stringify({ repositoryId: REPO_A, branch: "feature-a", at: Date.now() }));
    await mount(dom, url => {
      if (url.endsWith("/repositories?forRelease=1")) return ok(repositories([REPO_A, REPO_B]));
      if (url.includes(`/repositories/${REPO_A}/branches`)) return ok(branches(["main", "feature-a"]));
      return ok({});
    }, { openRegister: true });
    // Both the repository and ITS OWN branch are restored.
    assert.match(dom.text(), /org\/1111/);
    assert.match(dom.text(), /feature-a/);
    // The restored notice is rendered inside the dialog with role=status so it is announced to screen readers.
    const status = dom.window.document.querySelector("[role=dialog] [role=status]");
    assert.ok(status, "restored notice must be inside the dialog");
    assert.match(status.textContent ?? "", /已恢复离开前的仓库选择/);
    // The declaration is NOT restored: the preview must be read again before registering.
    assert.doesNotMatch(dom.text(), /SHA:/);
    const register = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => /确认注册/.test(node.textContent ?? ""));
    assert.equal(register?.hasAttribute("disabled"), true, "register must stay disabled until the declaration is read again");
  } finally { await dom.unmount(); }
});

test("an inaccessible draft repository does not let the next repository inherit its branch", async () => {
  const dom = await installAdminDom("http://localhost/deployments");
  try {
    dom.window.sessionStorage.setItem("mosaic-register-draft", JSON.stringify({ repositoryId: REPO_A, branch: "shared-name", at: Date.now() }));
    const calls = await mount(dom, url => {
      // Repository A is no longer listed (removed / inaccessible); only B is available and it HAS a same-named branch.
      if (url.endsWith("/repositories?forRelease=1")) return ok(repositories([REPO_B]));
      if (url.includes(`/repositories/${REPO_B}/branches`)) return ok(branches(["main", "shared-name"]));
      return ok({});
    }, { openRegister: true });
    // The draft repository is gone, so NOTHING is pre-selected: the user must choose, and the stale branch is dropped.
    assert.doesNotMatch(dom.text(), /shared-name/);
    assert.equal(calls.filter(call => call.url.includes(`/repositories/${REPO_B}/branches`)).length, 0, "branches are not loaded until a repository is chosen");
    assert.ok(dom.window.document.querySelector("#a-repo"), "repository select is rendered: " + dom.text());
    await dom.select("a-repo", /org\/2222/);
    assert.match(dom.text(), /org\/2222/);
    // B is selected, but the draft branch that belonged to A must not be applied to B: default branch wins.
    assert.match(dom.text(), /分支main/);
    assert.doesNotMatch(dom.text(), /shared-name/);
    const status = dom.window.document.querySelector("[role=dialog] [role=status]");
    assert.equal(status, null, "no restored notice when the saved pair could not be matched");
  } finally { await dom.unmount(); }
});

test("a Target with failed or unknown records but no healthy SHA is not labelled as having no deployment record", async () => {
  assert.deepEqual(targetHealthState([], undefined), { kind: "none", sourceRevision: null });
  assert.deepEqual(targetHealthState([{ attemptPhase: "failed" }, { attemptPhase: "unknown" }], undefined), { kind: "unhealthy", sourceRevision: null });
  assert.deepEqual(targetHealthState([{ attemptPhase: "failed" }], { sourceRevision: "a".repeat(40) }), { kind: "healthy", sourceRevision: "a".repeat(40) });
  // A healthy record WITHOUT a stored SHA is still healthy: it must never fall through to "never healthy".
  assert.deepEqual(targetHealthState([{ attemptPhase: "failed" }], { sourceRevision: null }), { kind: "healthy-unrecorded", sourceRevision: null });
  assert.deepEqual(targetHealthState([], { sourceRevision: null }), { kind: "healthy-unrecorded", sourceRevision: null });
  // The decision helper is explicit about precedence so the component cannot drift back to draft-first.
  assert.deepEqual(resolveRegisterEntry({ explicitRepository: REPO_B, draft: { repositoryId: REPO_A, branch: "feature-a" } }),
    { repositoryId: REPO_B, branch: undefined, restoredDraft: false, discardedDraft: true });
  assert.deepEqual(resolveRegisterEntry({ draft: { repositoryId: REPO_A, branch: "feature-a" } }),
    { repositoryId: REPO_A, branch: "feature-a", restoredDraft: true, discardedDraft: false });
});

test("deploy dialog: REPO_PREVIEW_STALE discards the old SHA, drops command reuse and requires an explicit re-check", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const app = { appId: "7", name: "app-seven", displayName: "App Seven", manifestDigest: "digest-1", codeSourceId: "1",
      manifest: { name: "app-seven", services: [{ name: "web", source: { type: "git", url: "https://example.test/org/repo.git", branch: "main" } }],
        domains: { prod: ["seven.example.test"] } }, repoRef: "https://example.test/org/repo.git", manifestDigestSource: "manifest" } as never;
    const source = { codeSourceId: "1", name: "repo", kind: "managed", config: {}, repository: { id: REPO_A, path: "org/repo", defaultBranch: "main", connectionName: "conn" } } as never;
    const target = { targetId: "1", name: "prod-target", state: "active", lastProbeOk: true } as never;
    const deployBodies: { expectedCommitSha?: string; clientCommandId?: string }[] = [];
    let previewCalls = 0;
    const calls = await mount(dom, (url, init) => {
      if (url.endsWith("/apps/from-repository/preview")) { previewCalls += 1; return ok({ commitSha: previewCalls === 1 ? "b".repeat(40) : "c".repeat(40), manifestDigest: "digest-1", manifest: {}, domainConflicts: [] }); }
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/origin-preview")) return originOk(init, ["seven.example.test"]);
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return deployBodies.length === 1 ? fail("REPO_PREVIEW_STALE") : ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial: { apps: [app], deployments: [], targets: [target], codeSources: [source] }, selectedId: "7", selectedEnv: "prod" });
    // Open the deploy dialog for app 7.
    const open = [...dom.window.document.querySelectorAll("button")].find(node => (node.textContent ?? "").trim() === "部署");
    assert.ok(open, "deploy button");
    await dom.act(async () => { open.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.match(dom.text(), /触发部署/);
    // The only usable Target is pre-selected, so the dialog already shows the fresh pre-check SHA.
    assert.match(dom.text(), /bbbbbbbbbbbb/);
    const submitButton = () => [...dom.window.document.querySelectorAll("[role=dialog] button")]
      .filter(node => (node.textContent ?? "").trim() === "触发部署").pop();
    const submit = submitButton();
    assert.ok(submit, "submit button");
    await dom.act(async () => { submit.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].expectedCommitSha, "b".repeat(40), "the first submit sends the pre-checked SHA");
    // The dialog now demands an explicit re-check and the stale SHA is no longer shown as the tip.
    assert.match(dom.text(), /重新预检后再提交|不会重复提交旧提交/);
    assert.equal(dom.window.document.querySelector("[role=dialog] [role=alert]") !== null, true);
    const recheck = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => /重新预检分支/.test(node.textContent ?? ""));
    assert.ok(recheck, "explicit re-check button");
    // The submit button is disabled until the re-check succeeds.
    const submitAfterStale = submitButton();
    assert.equal(submitAfterStale?.hasAttribute("disabled"), true, "submit must stay disabled after a stale pre-check");
    await dom.act(async () => { recheck.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    // After a successful re-check the NEW SHA is shown and submitting is allowed again.
    assert.match(dom.text(), /cccccccccccc/);
    assert.doesNotMatch(dom.text(), /bbbbbbbbbbbb/);
    const submitAfterRecheck = submitButton();
    assert.equal(submitAfterRecheck?.hasAttribute("disabled"), false, "submit is re-enabled after a fresh pre-check");
    assert.ok(!dom.text().includes("重新预检后再提交"));
    // A second submit uses the NEW SHA and a NEW command id: the stale command is never replayed.
    await dom.act(async () => { submitAfterRecheck!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].expectedCommitSha, "c".repeat(40), "the retry sends the freshly pre-checked SHA, not the stale one");
    assert.ok(deployBodies[0].clientCommandId && deployBodies[1].clientCommandId && deployBodies[0].clientCommandId !== deployBodies[1].clientCommandId,
      "command reuse is cancelled after a stale pre-check so the retry is a new request");
  } finally { await dom.unmount(); }
});

test("deploy dialog: a Target with only failed or unknown attempts is not described as having no deployment record", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const app = { appId: "7", name: "app-seven", displayName: "App Seven", manifestDigest: "digest-1", codeSourceId: "1",
      manifest: { name: "app-seven", services: [{ name: "web", source: { type: "git", url: "https://example.test/org/repo.git", branch: "main" } }],
        domains: { prod: ["seven.example.test"] } }, repoRef: "https://example.test/org/repo.git", manifestDigestSource: "manifest" } as never;
    const target = { targetId: "1", name: "prod-target", state: "active", lastProbeOk: true } as never;
    const source = { codeSourceId: "1", name: "repo", kind: "managed", config: {}, repository: { id: REPO_A, path: "org/repo", defaultBranch: "main", connectionName: "conn" } } as never;
    const base = { supplierAppId: null, supplierDeploymentRef: null, manifestDigest: null, supplierConsoleUrl: null, failureSummary: null,
      resolvedUrl: null, stateRaw: null, checkedAt: null, isStale: false, isDeploying: false, startedBy: null, createdAt: "2026-12-14T00:00:00.000Z" };
    // This Target DOES have records, but none of them ever reached a healthy attempt.
    const deployments = [
      { ...base, deploymentId: "31", appId: "7", envName: "prod", targetId: "1", attemptPhase: "unknown", sourceRevision: "f".repeat(40), state: "unknown" },
      { ...base, deploymentId: "30", appId: "7", envName: "prod", targetId: "1", attemptPhase: "failed", sourceRevision: "e".repeat(40), state: "failed" },
    ];
    await mount(dom, url => {
      if (url.endsWith("/apps/from-repository/preview")) return ok({ commitSha: "b".repeat(40), manifestDigest: "digest-1", manifest: {}, domainConflicts: [] });
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/origin-preview")) return originOk(init, ["seven.example.test"]);
      if (url.endsWith("/apps/7/integration")) return ok([]);
      return ok({});
    }, { initial: { apps: [app], deployments, targets: [target], codeSources: [source] }, selectedId: "7", selectedEnv: "prod" });
    const open = [...dom.window.document.querySelectorAll("button")].find(node => (node.textContent ?? "").trim() === "部署");
    assert.ok(open, "deploy button");
    await dom.act(async () => { open.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    // Must NOT claim there is no record; must say records exist but none reached a healthy state.
    assert.doesNotMatch(dom.text(), /该目标暂无部署记录/);
    assert.match(dom.text(), /有部署记录，但尚无一次达到健康状态/);
  } finally { await dom.unmount(); }
});

/** Shared fixture for the stale-path tests: a managed-repository app whose declaration differs from the branch tip. */
function staleFixture() {
  const app = { appId: "7", name: "app-seven", displayName: "App Seven", manifestDigest: "digest-old", codeSourceId: "1",
    manifest: { name: "app-seven", services: [{ name: "web", source: { type: "git", url: "https://example.test/org/repo.git", branch: "main" } }],
      domains: { prod: ["seven.example.test"] } }, repoRef: "https://example.test/org/repo.git", manifestDigestSource: "manifest" } as never;
  const target = { targetId: "1", name: "prod-target", state: "active", lastProbeOk: true } as never;
  const source = { codeSourceId: "1", name: "repo", kind: "managed", config: {}, repository: { id: REPO_A, path: "org/repo", defaultBranch: "main", connectionName: "conn" } } as never;
  const initial = { apps: [app], deployments: [], targets: [target], codeSources: [source] };
  return { app, initial };
}

function dialogButton(dom: AdminDom, label: RegExp) {
  return [...dom.window.document.querySelectorAll("[role=dialog] button")].filter(node => label.test(node.textContent ?? "")).pop();
}

/** Opens the deploy dialog for the stale fixture and returns the trigger button locator. */
async function openDeployDialog(dom: AdminDom) {
  const open = [...dom.window.document.querySelectorAll("button")].find(node => (node.textContent ?? "").trim() === "部署");
  assert.ok(open, "deploy button");
  await dom.act(async () => { open.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await dom.settle();
}

const commonDeployRoutes = (url: string, init?: RequestInit) => {
  if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
  if (url.endsWith("/origin-preview")) return originOk(init, ["seven.example.test"]);
  if (url.endsWith("/apps/7/integration")) return ok([]);
  return undefined;
};

test("manifest/sync returning REPO_PREVIEW_STALE goes through the same stale handling: no deploy, explicit re-check, new SHA", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const syncBodies: { expectedCommitSha: string; expectedManifestDigest: string }[] = [];
    const deployBodies: unknown[] = [];
    let previewCalls = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/apps/from-repository/preview")) {
        previewCalls += 1;
        // The tip differs from the saved declaration, so the submit button becomes "sync and deploy".
        return ok({ commitSha: previewCalls === 1 ? "b".repeat(40) : "c".repeat(40), manifestDigest: "digest-tip-" + previewCalls, manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/apps/7/manifest/sync") && init?.method === "POST") {
        syncBodies.push(JSON.parse(String(init.body)));
        return syncBodies.length === 1 ? fail("REPO_PREVIEW_STALE") : ok({ manifestDigest: "digest-tip-2" });
      }
      // After a successful sync the dialog reloads the app list: the backend now reports the synced declaration digest.
      if (url.endsWith("/apps") && init?.method === "GET") return ok(syncBodies.length > 1 ? [{ ...initial.apps[0], manifestDigest: "digest-tip-2" }] : initial.apps);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") { deployBodies.push(JSON.parse(String(init.body))); return ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } }); }
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/origin-preview")) return originOk(init, ["seven.example.test"]);
      if (url.endsWith("/apps/7/integration")) return ok([]);
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await dom.act(async () => { [...dom.window.document.querySelectorAll("button")].find(node => (node.textContent ?? "").trim() === "部署")!
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    const submit = () => dialogButton(dom, /同步声明并部署|触发部署/);
    assert.ok(submit(), "sync-and-deploy button");
    assert.match(dom.text(), /同步声明并部署/);
    await dom.act(async () => { submit()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    // The sync endpoint itself reported stale: the deploy endpoint must never have been called with the old SHA.
    assert.equal(syncBodies.length, 1);
    assert.equal(syncBodies[0].expectedCommitSha, "b".repeat(40));
    assert.equal(deployBodies.length, 0, "a stale sync must not fall through to deploy");
    assert.match(dom.text(), /重新预检分支/);
    assert.doesNotMatch(dom.text(), /bbbbbbbbbbbb/, "the stale tip is discarded");
    assert.equal(submit()?.hasAttribute("disabled"), true, "submit stays disabled until a fresh pre-check");
    // Explicit re-check yields a NEW SHA and a NEW declaration digest; only then may sync + deploy proceed.
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.match(dom.text(), /cccccccccccc/);
    assert.equal(submit()?.hasAttribute("disabled"), false);
    await dom.act(async () => { submit()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 2);
    assert.equal(syncBodies[1].expectedCommitSha, "c".repeat(40), "the retry syncs the freshly pre-checked SHA");
    assert.equal(syncBodies[1].expectedManifestDigest, "digest-old");
    // The successful sync changed the declaration digest: the submit stops, the origin preview is refetched for the
    // new digest, and the user confirms it with ANOTHER click before the deploy is sent.
    assert.equal(deployBodies.length, 0, "a successful sync never deploys from the stale closure");
    assert.match(dom.text(), /本次部署未提交，请核对下方刷新后的源站预览/);
    assert.equal(submit()?.hasAttribute("disabled"), false, "submit is enabled once the new origin preview is ready");
    await dom.act(async () => { submit()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal((deployBodies[0] as { expectedCommitSha?: string }).expectedCommitSha, "c".repeat(40));
    assert.equal((deployBodies[0] as { manifestDigest?: string }).manifestDigest, "digest-tip-2", "deploy uses the digest returned by the sync");
  } finally { await dom.unmount(); }
});

test("volume confirmation returning REPO_PREVIEW_STALE drops the old pending payload and cannot be resubmitted", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const deployBodies: { expectedCommitSha?: string; manifestDigest?: string; clientCommandId?: string; confirmVolumesRemoved?: boolean }[] = [];
    let previewCalls = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/apps/from-repository/preview")) {
        previewCalls += 1;
        // Same digest as the declaration: no sync step, so the submit goes straight to deploy.
        return ok({ commitSha: previewCalls === 1 ? "b".repeat(40) : "c".repeat(40), manifestDigest: "digest-old", manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        if (deployBodies.length === 1) return new Response(JSON.stringify({ failureCode: "CONFIRM_VOLUMES_REMOVAL", volumes: ["data"] }), { status: 409 });
        if (deployBodies.length === 2) return fail("REPO_PREVIEW_STALE");
        return ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/origin-preview")) return originOk(init, ["seven.example.test"]);
      if (url.endsWith("/apps/7/integration")) return ok([]);
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await dom.act(async () => { [...dom.window.document.querySelectorAll("button")].find(node => (node.textContent ?? "").trim() === "部署")!
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    const trigger = () => dialogButton(dom, /触发部署/);
    const proceed = () => dialogButton(dom, /^继续$|^确认$|继续/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].confirmVolumesRemoved, undefined, "the first submit does not confirm volumes");
    assert.ok(proceed(), "volume confirmation dialog with a proceed button: " + dom.text());
    assert.match(dom.text(), /data/);
    await dom.act(async () => { proceed()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].confirmVolumesRemoved, true);
    assert.equal(deployBodies[1].expectedCommitSha, "b".repeat(40));
    // The confirmation came back stale: the OLD pending payload is gone, the dialog is back on the deploy form,
    // and the proceed button no longer exists so the same payload cannot be clicked twice.
    assert.doesNotMatch(dom.text(), /bbbbbbbbbbbb/, "stale SHA is not shown");
    assert.match(dom.text(), /重新预检分支/);
    assert.ok(trigger(), "back on the deploy dialog");
    const resubmit = proceed();
    assert.equal(resubmit, undefined, "no proceed button remains: the stale volume confirmation cannot be resubmitted");
    assert.equal(trigger()?.hasAttribute("disabled"), true, "deploy is disabled until a fresh pre-check");
    const staleCommand = deployBodies[1].clientCommandId;
    assert.ok(staleCommand, "the stale payload carried a command id");
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.match(dom.text(), /cccccccccccc/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 3);
    assert.equal(deployBodies[2].expectedCommitSha, "c".repeat(40), "the new deploy uses the fresh SHA");
    assert.equal(deployBodies[2].confirmVolumesRemoved, undefined, "volume confirmation must be requested again for the NEW payload");
    assert.notEqual(deployBodies[2].clientCommandId, staleCommand, "command reuse was cancelled: this is a new request");
  } finally { await dom.unmount(); }
});

test("explicit register entry A → B re-render: a delayed A list never overwrites B and the dialog never stays loading", async () => {
  const dom = await installAdminDom("http://localhost/deployments?register=" + REPO_A);
  try {
    let releaseA!: (value: Response) => void;
    const aList = new Promise<Response>(resolve => { releaseA = resolve; });
    const calls: { url: string }[] = [];
    const handler: FetchHandler = (url) => {
      calls.push({ url });
      if (url.endsWith("/repositories?forRelease=1")) {
        // The FIRST list request (for entry A) hangs until the test releases it, after B has already been entered.
        if (calls.filter(call => call.url.endsWith("/repositories?forRelease=1")).length === 1) return aList;
        return ok(repositories([REPO_A, REPO_B]));
      }
      if (url.includes(`/repositories/${REPO_B}/branches`)) return ok(branches(["main", "dev"]));
      if (url.includes(`/repositories/${REPO_A}/branches`)) return ok(branches(["main", "feature-a"]));
      return ok({});
    };
    const Component = async () => {
      const module = await import("../src/components/deployments-manager") as never as { DeploymentsManager?: unknown; default?: { DeploymentsManager?: unknown } };
      return (module.DeploymentsManager ?? module.default?.DeploymentsManager) as { (props: unknown): unknown };
    };
    const fetchMock = async (url: unknown, init?: RequestInit) => {
      const text = String(url);
      return handler(text, init);
    };
    Object.defineProperty(globalThis, "fetch", { value: fetchMock, configurable: true, writable: true });
    Object.defineProperty(dom.window, "fetch", { value: fetchMock, configurable: true, writable: true });
    const DeploymentsManager = await Component();
    await dom.render(dom.React.createElement(DeploymentsManager, { initial: emptyInitial, permissions, locale: "zh-CN", showHistory: false,
      declarations: null, portalLinks: {}, registerRepository: REPO_A }));
    await dom.settle(2);
    // Entry A is waiting on its (hanging) list. Now the same component re-renders with an explicit entry B.
    await dom.render(dom.React.createElement(DeploymentsManager, { initial: emptyInitial, permissions, locale: "zh-CN", showHistory: false,
      declarations: null, portalLinks: {}, registerRepository: REPO_B }));
    await dom.settle();
    // B is listed and selected WITHOUT waiting for A.
    assert.match(dom.text(), /org\/2222/);
    assert.ok(calls.some(call => call.url.includes(`/repositories/${REPO_B}/branches`)), "B branches are loaded");
    assert.ok(!calls.some(call => call.url.includes(`/repositories/${REPO_A}/branches`)), "A branches are never requested");
    // Release the late A response: it must be discarded (the A effect was cleaned up), not written over B.
    releaseA(ok(repositories([REPO_A])));
    await dom.settle();
    assert.match(dom.text(), /org\/2222/);
    assert.doesNotMatch(dom.text(), /org\/1111/, "late A list must not replace the B list");
    assert.match(dom.text(), /分支main/);
    assert.doesNotMatch(dom.text(), /加载中|处理中/, "the dialog is not stuck on loading");
    assert.equal(dom.window.document.querySelector("[role=dialog] #a-repo") !== null, true, "repository select is rendered");
  } finally { await dom.unmount(); }
});

test("sync succeeded but GET /apps failed: the confirmed digest is kept and the next sync uses it after the branch moves again", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const baselineBefore = "digest-old";
    const baselineAfterSync = "digest-synced";
    const syncBodies: { expectedManifestDigest: string; expectedCommitSha: string }[] = [];
    const deployBodies: { manifestDigest: string; expectedCommitSha?: string }[] = [];
    let appsReads = 0;
    let previewCalls = 0;
    await mount(dom, (url, init) => {
      const common = commonDeployRoutes(url, init);
      if (common) return common;
      if (url.endsWith("/apps/from-repository/preview")) {
        previewCalls += 1;
        return ok({ commitSha: (previewCalls === 1 ? "b" : "c").repeat(40), manifestDigest: previewCalls === 1 ? "digest-tip-1" : "digest-tip-2", manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/apps/7/manifest/sync") && init?.method === "POST") {
        syncBodies.push(JSON.parse(String(init.body)));
        // The sync itself SUCCEEDS and reports the new baseline.
        return ok({ manifestDigest: baselineAfterSync });
      }
      if (url.endsWith("/apps") && init?.method === "GET") {
        appsReads += 1;
        // The follow-up read after the first sync FAILS. Later reads (explicit refresh) succeed with the synced digest.
        if (appsReads === 1) return fail("NETWORK_UNAVAILABLE");
        return ok([{ ...initial.apps[0], manifestDigest: baselineAfterSync }]);
      }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        // First deploy attempt is stale so the user has to re-check and resync; the second one succeeds.
        return deployBodies.length === 1 ? fail("REPO_PREVIEW_STALE") : ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    // 1) sync succeeds, GET /apps fails → the submit stops (the declaration changed), the confirmed digest is kept
    // for the dialog, and the origin preview is refetched FOR that digest. The user confirms it with another click.
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 1);
    assert.equal(syncBodies[0].expectedManifestDigest, baselineBefore);
    assert.equal(appsReads, 1, "the follow-up app read was attempted once and failed");
    assert.equal(deployBodies.length, 0, "a failed GET never lets the stale closure deploy");
    assert.match(dom.text(), /刷新应用列表失败/, "the user is told the read failed");
    assert.match(dom.text(), /已保留本次同步确认的声明基线/, "the user is told the baseline is kept");
    assert.match(dom.text(), /本次部署未提交，请核对下方刷新后的源站预览/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, baselineAfterSync, "deploy uses the digest confirmed by the sync response");
    assert.equal(syncBodies.length, 2, "the second click re-syncs (the preview digest still differs) and then deploys");
    assert.equal(syncBodies[1].expectedManifestDigest, baselineAfterSync, "the re-sync uses the digest confirmed by the FIRST sync");
    // 2) The deploy came back stale → explicit re-check → the branch moved again → a SECOND sync is required.
    assert.match(dom.text(), /重新预检分支/);
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.match(dom.text(), /cccccccccccc/);
    assert.match(dom.text(), /同步声明并部署/, "second sync required");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 3);
    // THE regression: the second sync must be based on the digest confirmed by the FIRST sync response, even though
    // the GET /apps that followed it failed. Falling back to digest-old would resync against a stale baseline.
    assert.equal(syncBodies[2].expectedManifestDigest, baselineAfterSync);
    assert.notEqual(syncBodies[2].expectedManifestDigest, baselineBefore);
    assert.equal(syncBodies[2].expectedCommitSha, "c".repeat(40));
    // The third sync reports the SAME digest the dialog already shows, so the declaration did not change and the
    // deploy proceeds in the same click (no stale origin / environment can be carried: the preview is bound to it).
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].manifestDigest, baselineAfterSync);
    assert.equal(deployBodies[1].expectedCommitSha, "c".repeat(40));
  } finally { await dom.unmount(); }
});

test("sync returned D1 but GET /apps returned D2 from another session: no deploy, explicit re-check, then a fresh sync on D2", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const baselineBefore = "digest-old";
    const d1 = "digest-synced-d1";
    const d2 = "digest-other-session-d2";
    const d3 = "digest-synced-d3";
    const syncBodies: { expectedManifestDigest: string; expectedCommitSha: string }[] = [];
    const deployBodies: { manifestDigest: string; expectedCommitSha?: string }[] = [];
    let appsReads = 0;
    let previewCalls = 0;
    await mount(dom, (url, init) => {
      const common = commonDeployRoutes(url, init);
      if (common) return common;
      if (url.endsWith("/apps/from-repository/preview")) {
        previewCalls += 1;
        return ok({ commitSha: (previewCalls === 1 ? "b" : "c").repeat(40), manifestDigest: previewCalls === 1 ? "digest-tip-1" : "digest-tip-2", manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/apps/7/manifest/sync") && init?.method === "POST") {
        syncBodies.push(JSON.parse(String(init.body)));
        // First sync confirms D1; the second sync (after the explicit re-check) confirms D3.
        return ok({ manifestDigest: syncBodies.length === 1 ? d1 : d3 });
      }
      if (url.endsWith("/apps") && init?.method === "GET") {
        appsReads += 1;
        // Another session moved the declaration while ours was syncing: the refreshed row carries D2, not D1.
        if (appsReads === 1) return ok([{ ...initial.apps[0], manifestDigest: d2 }]);
        return ok([{ ...initial.apps[0], manifestDigest: d3 }]);
      }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 1);
    assert.equal(syncBodies[0].expectedManifestDigest, baselineBefore);
    assert.equal(appsReads, 1);
    // THE regression: D1 (sync) and D2 (GET) disagree, so NOTHING may be submitted. A mixed payload would carry the
    // old pre-check SHA against a declaration another session changed.
    assert.equal(deployBodies.length, 0, "no deploy request may be sent when the sync and refresh digests disagree");
    assert.match(dom.text(), /本次部署未提交/, "the user is told the deployment was not submitted");
    assert.match(dom.text(), /重新预检分支并重新同步/, "the user is told to re-check and sync again");
    assert.equal(dom.window.document.querySelector("[role=dialog] [role=alert]") !== null, true, "the mismatch is announced as an alert");
    // The stale gate is on: the submit stays disabled until an explicit re-check succeeds.
    const blocked = trigger();
    assert.equal(blocked?.hasAttribute("disabled"), true, "submit must stay disabled after the digest mismatch");
    // Manual re-check only: no automatic pre-check was fired by the mismatch itself.
    assert.equal(previewCalls, 1, "the mismatch must not auto-refresh the preview");
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(previewCalls, 2, "the explicit click started a new preview generation");
    assert.match(dom.text(), /cccccccccccc/, "the NEW SHA is shown");
    assert.doesNotMatch(dom.text(), /本次部署未提交/, "the mismatch notice is cleared by the explicit re-check");
    assert.equal(deployBodies.length, 0, "re-checking alone never deploys");
    // The next submit syncs against D2 (what the refreshed list actually reported), then deploys with the NEW SHA and D3.
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 2);
    assert.equal(syncBodies[1].expectedManifestDigest, d2, "the second sync uses the refreshed D2 baseline, never the abandoned D1");
    assert.equal(syncBodies[1].expectedCommitSha, "c".repeat(40));
    assert.equal(deployBodies.length, 0, "the second sync changed the digest (D3) and stops for confirmation");
    assert.equal(trigger()?.hasAttribute("disabled"), false, "submit is enabled once the D3 origin preview is ready");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, d3, "deploy uses the digest confirmed by the second sync");
    assert.equal(deployBodies[0].expectedCommitSha, "c".repeat(40));
    assert.notEqual(deployBodies[0].manifestDigest, d2);
  } finally { await dom.unmount(); }
});

test("sync adopts D2 with changed domains: the D1 origin preview is discarded and a fresh D2 preview must load before submit", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const d1 = "digest-old";
    const d2 = "digest-new-domains";
    const syncBodies: { expectedManifestDigest: string; expectedCommitSha: string }[] = [];
    const originBodies: { envName: string; targetId: string }[] = [];
    const deployBodies: { manifestDigest: string; envName: string }[] = [];
    let appsReads = 0;
    let previewCalls = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) {
        previewCalls += 1;
        return ok({ commitSha: "b".repeat(40), manifestDigest: "digest-tip", manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/apps/7/manifest/sync") && init?.method === "POST") {
        syncBodies.push(JSON.parse(String(init.body)));
        return ok({ manifestDigest: d2 });
      }
      if (url.endsWith("/apps") && init?.method === "GET") {
        appsReads += 1;
        // The refreshed row AGREES with the sync digest (D2) but its declaration moved the domain.
        return ok([{ ...initial.apps[0], manifestDigest: d2, manifest: { ...initial.apps[0].manifest, domains: { prod: ["new.example.test"] } } }]);
      }
      if (url.endsWith("/origin-preview") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { envName: string; targetId: string };
        originBodies.push(body);
        // The server answers by declaration: the D1 preview returned the OLD domain, the D2 preview the NEW one.
        return originOk(init, [originBodies.length === 1 ? "old.example.test" : "new.example.test"]);
      }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    assert.match(dom.text(), /old\.example\.test/, "the D1 origin preview is shown before the sync");
    assert.equal(originBodies.length, 1);
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 1);
    assert.equal(syncBodies[0].expectedManifestDigest, d1);
    assert.equal(appsReads, 1);
    // The declaration changed (D2): the origin preview is keyed by digest, so a SECOND preview was fetched for D2
    // and the stale D1 domain is no longer displayed.
    assert.equal(originBodies.length, 2, "a fresh origin preview is fetched for the new declaration");
    assert.match(dom.text(), /new\.example\.test/, "the D2 domain is shown");
    assert.doesNotMatch(dom.text(), /old\.example\.test/, "the D1 domain must not survive the declaration change");
    assert.match(dom.text(), /本次部署未提交，请核对下方刷新后的源站预览/, "the user is told to review the refreshed preview");
    // The sync did NOT deploy from the stale closure: the user confirms the new preview and submits again.
    assert.equal(deployBodies.length, 0, "the sync itself must not deploy when the declaration content changed");
    const again = trigger();
    assert.equal(again?.hasAttribute("disabled"), false, "submit is enabled once the D2 preview is ready");
    await dom.act(async () => { again!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, d2, "the deploy uses the D2 digest");
    assert.doesNotMatch(dom.text(), /本次部署未提交，请核对下方刷新后的源站预览/, "the notice clears after the confirmed submit");
  } finally { await dom.unmount(); }
});

test("sync adopts D2 that removed the selected environment: the selection is discarded and a fresh preview is required", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    initial.apps[0] = { ...initial.apps[0], manifest: { ...initial.apps[0].manifest, domains: { prod: ["seven.example.test"], staging: ["stage.example.test"] } } } as never;
    const d1 = "digest-old";
    const d2 = "digest-new-no-prod";
    const syncBodies: { expectedManifestDigest: string }[] = [];
    const originBodies: { envName: string }[] = [];
    const deployBodies: { envName: string; manifestDigest: string }[] = [];
    let appsReads = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) return ok({ commitSha: "b".repeat(40), manifestDigest: "digest-tip", manifest: {}, domainConflicts: [] });
      if (url.endsWith("/apps/7/manifest/sync") && init?.method === "POST") {
        syncBodies.push(JSON.parse(String(init.body)));
        return ok({ manifestDigest: d2 });
      }
      if (url.endsWith("/apps") && init?.method === "GET") {
        appsReads += 1;
        // D2 agrees on the digest but no longer declares "prod".
        return ok([{ ...initial.apps[0], manifestDigest: d2, manifest: { ...initial.apps[0].manifest, domains: { staging: ["stage.example.test"] } } }]);
      }
      if (url.endsWith("/origin-preview") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { envName: string };
        originBodies.push(body);
        return originOk(init, body.envName === "staging" ? ["stage.example.test"] : ["seven.example.test"]);
      }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return ok({ deployment: { deploymentId: "1", appId: "7", envName: "staging", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod", permissions: [...permissions, "deploy:staging:app-seven"] });
    await openDeployDialog(dom);
    assert.equal(originBodies[0]?.envName, "prod", "the dialog starts on prod from D1");
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 1);
    assert.equal(appsReads, 1);
    // THE regression: D2 has no "prod", so the stale selection must be discarded, the user told, and NOTHING deployed.
    assert.equal(deployBodies.length, 0, "no deploy may target an environment the refreshed declaration no longer has");
    assert.match(dom.text(), /同步后的声明更改了域名或环境/, "the declaration change is announced");
    assert.equal(dom.window.document.querySelector("[role=dialog] [role=alert]") !== null, true, "announced as an alert");
    assert.match(dom.text(), /staging/, "the environment switched to one that D2 still declares");
    // The origin preview for the NEW environment was fetched; the prod preview is never reused.
    assert.ok(originBodies.some(call => call.envName === "staging"), "a fresh origin preview for staging was fetched");
    // Submit only after the new preview is ready: the trigger is enabled and uses the CURRENT environment + digest.
    const afterSwitch = trigger();
    assert.equal(afterSwitch?.hasAttribute("disabled"), false, "submit is enabled once the new preview is ready");
    await dom.act(async () => { afterSwitch!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].envName, "staging");
    assert.equal(deployBodies[0].manifestDigest, d2);
  } finally { await dom.unmount(); }
});

test("origin preview refused because the declaration moved (D1 shown, D2 stored): reload adopts D2, invalidates the old pre-check, explicit re-check recovers", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const d1 = "digest-old";
    const d2 = "digest-other-session-d2";
    const deployBodies: { manifestDigest: string }[] = [];
    const previewBodies: { repositoryId: string; branch: string }[] = [];
    let originCalls = 0;
    let appsReads = 0;
    // D2 is stored from the start (another session). Core keeps refusing D1 for the whole test: a plain retry can
    // never recover. Only a reload that ADOPTS D2 and a fresh pre-check may proceed.
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) {
        previewBodies.push(JSON.parse(String(init?.body)));
        // After the reload the fresh pre-check yields a NEW SHA and a digest that matches D2, so no sync is needed.
        return ok({ commitSha: (previewBodies.length === 1 ? "b" : "c").repeat(40), manifestDigest: previewBodies.length === 1 ? "digest-tip-1" : d2, manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/origin-preview") && init?.method === "POST") {
        originCalls += 1;
        const expected = (JSON.parse(String(init.body)) as { expectedManifestDigest?: string }).expectedManifestDigest;
        // Core answers DEPLOY_CONFIGURATION_CHANGED while the dialog still shows D1; D2 gets a real preview.
        if (expected !== d2) return fail("DEPLOY_CONFIGURATION_CHANGED");
        return ok({ domains: ["seven.example.test"], origin: null, manifestDigest: d2 });
      }
      if (url.endsWith("/apps") && init?.method === "GET") { appsReads += 1; return ok([{ ...initial.apps[0], manifestDigest: d2 }]); }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") { deployBodies.push(JSON.parse(String(init.body))); return ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } }); }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    assert.equal(originCalls, 1);
    assert.match(dom.text(), /部署配置已经更新/, "the conflict is surfaced");
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit stays disabled while the preview is not bound to the shown digest");
    // The conflict button is the reload path, NOT a same-digest retry.
    const reload = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => node.getAttribute("aria-label") === "重新读取当前声明并重新预检");
    assert.ok(reload, "reload-declaration button");
    await dom.act(async () => { reload!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(appsReads, 1, "the conflict reload re-read the app list");
    assert.equal(originCalls, 2, "the origin preview was refetched bound to D2");
    assert.match(dom.text(), /seven\.example\.test/, "the D2 preview is shown");
    assert.match(dom.text(), /重新预检分支/, "the old pre-check was invalidated: an explicit re-check is required");
    assert.doesNotMatch(dom.text(), /bbbbbbbbbbbb/, "the old SHA is not shown as the tip");
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit stays disabled until the explicit re-check");
    assert.equal(previewBodies.length, 1, "the reload did not auto-run a pre-check");
    assert.equal(deployBodies.length, 0, "nothing deployed during recovery");
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(previewBodies.length, 2);
    assert.match(dom.text(), /cccccccccccc/, "the fresh pre-check SHA is shown");
    assert.equal(trigger()?.hasAttribute("disabled"), false, "submit is enabled after the fresh pre-check");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, d2, "the deploy is bound to D2, never to the abandoned D1");
  } finally { await dom.unmount(); }
});

test("deploy refused with DEPLOY_CONFIGURATION_CHANGED: old SHA discarded, reload + manual re-check required, deploy bound to D2", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const d1 = "digest-old";
    const d2 = "digest-other-session-d2";
    const deployBodies: { manifestDigest: string; expectedCommitSha?: string }[] = [];
    const previewBodies: unknown[] = [];
    let appsReads = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) {
        previewBodies.push(JSON.parse(String(init?.body)));
        // The preview digest equals the declaration, so NO sync is involved: the deploy itself is what gets refused.
        return ok({ commitSha: (previewBodies.length === 1 ? "b" : "c").repeat(40), manifestDigest: previewBodies.length === 1 ? d1 : d2, manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/origin-preview") && init?.method === "POST") {
        const expected = (JSON.parse(String(init.body)) as { expectedManifestDigest?: string }).expectedManifestDigest;
        // D1 origin loaded fine BEFORE D2 was committed; after the reload D2 gets its own preview.
        return ok({ domains: [expected === d2 ? "seven-d2.example.test" : "seven.example.test"], origin: null, manifestDigest: expected });
      }
      if (url.endsWith("/apps") && init?.method === "GET") { appsReads += 1; return ok([{ ...initial.apps[0], manifestDigest: d2 }]); }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return deployBodies.length === 1 ? fail("DEPLOY_CONFIGURATION_CHANGED")
          : ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    assert.match(dom.text(), /bbbbbbbbbbbb/, "the D1 pre-check SHA is shown");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, d1, "the refused deploy carried D1");
    // THE regression: the refusal invalidates the old SHA / command and shows the reload path, NOT a plain retry.
    assert.match(dom.text(), /旧的提交 SHA、源站和确认载荷已废弃/, "the user is told the old payload was discarded");
    assert.doesNotMatch(dom.text(), /bbbbbbbbbbbb/, "the old SHA is no longer shown");
    assert.match(dom.text(), /重新读取当前声明并重新预检/, "the reload entry is offered");
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit stays disabled");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1, "a second click cannot resubmit the old payload");
    const reload = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => node.textContent?.includes("重新读取当前声明并重新预检"));
    assert.ok(reload, "reload button");
    await dom.act(async () => { reload!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(appsReads, 1, "the reload re-read the app list");
    assert.match(dom.text(), /seven-d2\.example\.test/, "the D2 origin preview is shown");
    assert.equal(previewBodies.length, 1, "the reload itself does not run a pre-check");
    assert.equal(trigger()?.hasAttribute("disabled"), true, "still gated until the manual pre-check");
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(previewBodies.length, 2);
    assert.match(dom.text(), /cccccccccccc/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].manifestDigest, d2, "the new deploy is bound to D2");
    assert.equal(deployBodies[1].expectedCommitSha, "c".repeat(40));
  } finally { await dom.unmount(); }
});

test("volume confirmation refused with DEPLOY_CONFIGURATION_CHANGED: the pending payload is dropped and cannot be resubmitted", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const d1 = "digest-old";
    const d2 = "digest-other-session-d2";
    const deployBodies: { confirmVolumesRemoved?: boolean; manifestDigest: string }[] = [];
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) return ok({ commitSha: "b".repeat(40), manifestDigest: d1, manifest: {}, domainConflicts: [] });
      if (url.endsWith("/origin-preview") && init?.method === "POST") return originOk(init, ["seven.example.test"]);
      if (url.endsWith("/apps") && init?.method === "GET") return ok([{ ...initial.apps[0], manifestDigest: d2 }]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        if (deployBodies.length === 1) return new Response(JSON.stringify({ failureCode: "CONFIRM_VOLUMES_REMOVAL", volumes: ["data"] }), { status: 409 });
        return fail("DEPLOY_CONFIGURATION_CHANGED");
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    const proceed = () => dialogButton(dom, /继续/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.ok(proceed(), "volume confirmation shown");
    await dom.act(async () => { proceed()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].confirmVolumesRemoved, true);
    // THE regression: the confirm editor is gone, its pending payload (old SHA / digest / command) is dropped, and
    // the dialog is on the reload path. A further click must not resubmit the confirmation payload.
    assert.equal(proceed(), undefined, "the volume confirmation editor is closed");
    assert.match(dom.text(), /旧的提交 SHA、源站和确认载荷已废弃/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2, "the old confirmation payload cannot be resubmitted");
    assert.ok([...dom.window.document.querySelectorAll("[role=dialog] button")].some(node => node.textContent?.includes("重新读取当前声明并重新预检")));
  } finally { await dom.unmount(); }
});

/** Manual Git / image source: no managed repository, so no branch pre-check exists for this app. */
function manualSourceFixture() {
  const { app, initial } = staleFixture();
  const manualSource = { codeSourceId: "1", name: "manual-repo", kind: "git-url", config: { address: "https://example.test/org/repo.git" } } as never;
  const manualApp = { ...app, repoRef: undefined, codeSources: undefined } as never;
  return { app: manualApp, initial: { ...initial, apps: [manualApp], codeSources: [manualSource] } };
}

test("manual source deploy conflict: the reload entry is visible, same-digest reload refetches origin, submit recovers without a branch pre-check", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = manualSourceFixture();
    const d1 = "digest-old";
    const deployBodies: { manifestDigest: string; expectedCommitSha?: string }[] = [];
    let originCalls = 0;
    let previewCalls = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      // A manual source must never ask for a repository preview; count any such request so the test can prove it.
      if (url.endsWith("/apps/from-repository/preview")) { previewCalls += 1; return ok({}); }
      if (url.endsWith("/origin-preview") && init?.method === "POST") { originCalls += 1; return originOk(init, ["seven.example.test"]); }
      // Same digest on reload (D1→D2→D1): only the explicit origin bump can produce a fresh request.
      if (url.endsWith("/apps") && init?.method === "GET") return ok([{ ...initial.apps[0], manifestDigest: d1 }]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return deployBodies.length === 1 ? fail("DEPLOY_CONFIGURATION_CHANGED")
          : ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /触发部署/);
    assert.equal(trigger()?.hasAttribute("disabled"), false, "manual source: origin loaded, submit enabled");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, d1);
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit disabled after the conflict");
    // THE regression: the reload entry is rendered for a manual source (it used to live only inside the managed block).
    const reload = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => node.textContent?.includes("重新读取当前声明并重新预检"));
    assert.ok(reload, "reload entry visible for a manual source: " + dom.text());
    assert.match(dom.text(), /旧的提交 SHA、源站和确认载荷已废弃/);
    assert.equal(originCalls, 1);
    await dom.act(async () => { reload!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(originCalls, 2, "same-digest reload still forced a new digest-bound origin request");
    assert.doesNotMatch(dom.text(), /重新预检分支/, "no branch pre-check is demanded for a manual source");
    assert.doesNotMatch(dom.text(), /重新读取当前声明并重新预检/, "the reload entry is gone once the declaration was adopted");
    assert.equal(trigger()?.hasAttribute("disabled"), false, "submit recovers once the origin preview for the reloaded digest is ready");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].manifestDigest, d1, "the recovered deploy is bound to the reloaded digest");
    assert.equal(previewCalls, 0, "a manual source never runs a repository branch pre-check");
  } finally { await dom.unmount(); }
});

test("manual source reload with a HANGING second origin request: submit stays disabled and no request is added until it succeeds", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = manualSourceFixture();
    const d1 = "digest-old";
    const deployBodies: { manifestDigest: string }[] = [];
    let originCalls = 0;
    let releaseSecondOrigin!: (value: Response) => void;
    const secondOrigin = new Promise<Response>(resolve => { releaseSecondOrigin = resolve; });
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) return ok({});
      if (url.endsWith("/origin-preview") && init?.method === "POST") {
        originCalls += 1;
        // The reload reads back the SAME digest; the second (forced) origin request hangs until released.
        return originCalls === 1 ? originOk(init, ["seven.example.test"]) : secondOrigin;
      }
      if (url.endsWith("/apps") && init?.method === "GET") return ok([{ ...initial.apps[0], manifestDigest: d1 }]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return deployBodies.length === 1 ? fail("DEPLOY_CONFIGURATION_CHANGED")
          : ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /触发部署/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    const reload = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => node.textContent?.includes("重新读取当前声明并重新预检"));
    assert.ok(reload, "reload button");
    await dom.act(async () => { reload!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(originCalls, 2, "the reload forced the second digest-bound origin request, which is now pending");
    // THE regression: while the second request hangs, the OLD preview must not be reused to enable submit.
    assert.doesNotMatch(dom.text(), /seven\.example\.test/, "the old origin preview is no longer displayed while the new one is pending");
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit stays disabled while the origin request is pending");
    // Clicking the disabled trigger and re-rendering must not add any deploy or origin request.
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1, "no deploy while the origin preview is pending");
    assert.equal(originCalls, 2, "no extra origin request while one is pending");
    // Only a successful response for the CURRENT generation enables submit.
    await dom.act(async () => { releaseSecondOrigin(originOk({ body: JSON.stringify({ expectedManifestDigest: d1 }) }, ["seven.example.test"])); });
    await dom.settle();
    assert.match(dom.text(), /seven\.example\.test/, "the fresh preview is displayed");
    assert.equal(trigger()?.hasAttribute("disabled"), false, "submit is enabled after the fresh origin preview succeeds");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].manifestDigest, d1);
  } finally { await dom.unmount(); }
});

test("manual source reload whose second origin request FAILS: submit stays disabled, no retry storm, manual refresh recovers", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = manualSourceFixture();
    const d1 = "digest-old";
    const deployBodies: { manifestDigest: string }[] = [];
    let originCalls = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) return ok({});
      if (url.endsWith("/origin-preview") && init?.method === "POST") {
        originCalls += 1;
        if (originCalls === 1) return originOk(init, ["seven.example.test"]);
        // The forced second request fails; the manual refresh (third) succeeds.
        return originCalls === 2 ? fail("NETWORK_UNAVAILABLE") : originOk(init, ["seven.example.test"]);
      }
      if (url.endsWith("/apps") && init?.method === "GET") return ok([{ ...initial.apps[0], manifestDigest: d1 }]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return deployBodies.length === 1 ? fail("DEPLOY_CONFIGURATION_CHANGED")
          : ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /触发部署/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    const reload = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => node.textContent?.includes("重新读取当前声明并重新预检"));
    assert.ok(reload, "reload button");
    await dom.act(async () => { reload!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(originCalls, 2);
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit stays disabled when the origin request failed");
    assert.doesNotMatch(dom.text(), /seven\.example\.test/, "no stale preview is shown after the failure");
    // No automatic retry: the request count stays at 2 until the user clicks the manual refresh.
    await dom.settle();
    assert.equal(originCalls, 2, "no automatic retry after a failed origin request");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1, "no deploy while the origin preview is in error");
    const refresh = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => node.getAttribute("aria-label") === "刷新");
    assert.ok(refresh, "manual origin refresh button");
    await dom.act(async () => { refresh!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(originCalls, 3, "only the explicit click produced another request");
    assert.equal(trigger()?.hasAttribute("disabled"), false, "submit recovers after the manual refresh succeeds");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
  } finally { await dom.unmount(); }
});

test("manual source volume confirmation conflict: the pending payload is dropped and the reload entry is visible", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = manualSourceFixture();
    const deployBodies: { confirmVolumesRemoved?: boolean; manifestDigest: string }[] = [];
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) return ok({});
      if (url.endsWith("/origin-preview") && init?.method === "POST") return originOk(init, ["seven.example.test"]);
      if (url.endsWith("/apps") && init?.method === "GET") return ok([{ ...initial.apps[0], manifestDigest: "digest-old" }]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        if (deployBodies.length === 1) return new Response(JSON.stringify({ failureCode: "CONFIRM_VOLUMES_REMOVAL", volumes: ["data"] }), { status: 409 });
        return fail("DEPLOY_CONFIGURATION_CHANGED");
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /触发部署/);
    const proceed = () => dialogButton(dom, /继续/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.ok(proceed(), "volume confirmation shown");
    await dom.act(async () => { proceed()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].confirmVolumesRemoved, true);
    // THE regression: the confirmation payload is dropped, the editor is closed and the reload entry is visible
    // even though this manual source has no managed-repository block.
    assert.equal(proceed(), undefined, "volume confirmation editor closed");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2, "the old confirmation payload cannot be resubmitted");
    assert.ok([...dom.window.document.querySelectorAll("[role=dialog] button")].some(node => node.textContent?.includes("重新读取当前声明并重新预检")),
      "reload entry visible for a manual source");
  } finally { await dom.unmount(); }
});

test("D1→D2→D1: a reload that reads back the SAME digest still forces a fresh digest-bound origin request", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const d1 = "digest-old";
    const deployBodies: unknown[] = [];
    let originCalls = 0;
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) return ok({ commitSha: "b".repeat(40), manifestDigest: d1, manifest: {}, domainConflicts: [] });
      if (url.endsWith("/origin-preview") && init?.method === "POST") { originCalls += 1; return originOk(init, ["seven.example.test"]); }
      // The reload reads D1 again (the declaration went D1→D2→D1): the editor digest does NOT change.
      if (url.endsWith("/apps") && init?.method === "GET") return ok([{ ...initial.apps[0], manifestDigest: d1 }]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") { deployBodies.push(JSON.parse(String(init.body))); return fail("DEPLOY_CONFIGURATION_CHANGED"); }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    assert.equal(originCalls, 1, "D1 origin loaded before the conflict");
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    const reload = [...dom.window.document.querySelectorAll("[role=dialog] button")].find(node => node.textContent?.includes("重新读取当前声明并重新预检"));
    assert.ok(reload, "reload button");
    await dom.act(async () => { reload!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    // Same digest, so the origin effect dependencies are unchanged: only the explicit bump can produce a new request.
    assert.equal(originCalls, 2, "the reload forced a NEW digest-bound origin request");
    assert.match(dom.text(), /重新预检分支/, "manual re-check still required");
    assert.doesNotMatch(dom.text(), /部署配置已经更新/, "no stale origin error is retained after the reload");
  } finally { await dom.unmount(); }
});

test("sync changed only the origin URL (domains identical): the submit still stops and never deploys from the old origin", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    const d1 = "digest-old";
    const d2 = "digest-new-origin-only";
    const syncBodies: { expectedManifestDigest: string }[] = [];
    const deployBodies: { manifestDigest: string }[] = [];
    await mount(dom, (url, init) => {
      if (url.endsWith("/pull-access?targetId=1")) return ok({ state: "not-managed", repositoryId: null });
      if (url.endsWith("/apps/7/integration")) return ok([]);
      if (url.endsWith("/apps/from-repository/preview")) return ok({ commitSha: "b".repeat(40), manifestDigest: "digest-tip", manifest: {}, domainConflicts: [] });
      if (url.endsWith("/apps/7/manifest/sync") && init?.method === "POST") { syncBodies.push(JSON.parse(String(init.body))); return ok({ manifestDigest: d2 }); }
      if (url.endsWith("/apps") && init?.method === "GET") {
        // The domain list is IDENTICAL to D1; only the private origin (scheme/host/port) moved.
        return ok([{ ...initial.apps[0], manifestDigest: d2, manifest: { ...initial.apps[0].manifest, origins: { prod: "https://new-origin.internal:9443" } } }]);
      }
      if (url.endsWith("/origin-preview") && init?.method === "POST") return originOk(init, ["seven.example.test"]);
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") { deployBodies.push(JSON.parse(String(init.body))); return ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } }); }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 1);
    assert.equal(syncBodies[0].expectedManifestDigest, d1);
    // Comparing domains alone would have let this through; the digest comparison stops it.
    assert.equal(deployBodies.length, 0, "the deploy must not run with the origin preview computed for the old declaration");
    assert.match(dom.text(), /本次部署未提交，请核对下方刷新后的源站预览/);
    assert.equal(trigger()?.hasAttribute("disabled"), false, "the digest-bound preview for D2 is ready");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, d2);
  } finally { await dom.unmount(); }
});

test("sync succeeded, then volume confirmation went stale: the confirm editor keeps the synced digest as the next baseline", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    // The declaration digest on record BEFORE the sync.
    const baselineBefore = "digest-old";
    // The digest the backend reports AFTER a successful sync (and on the subsequent GET /apps).
    const baselineAfterSync = "digest-synced";
    const syncBodies: { expectedManifestDigest: string; expectedCommitSha: string }[] = [];
    const deployBodies: { manifestDigest: string; expectedCommitSha?: string; confirmVolumesRemoved?: boolean }[] = [];
    let previewCalls = 0;
    await mount(dom, (url, init) => {
      const common = commonDeployRoutes(url, init);
      if (common) return common;
      if (url.endsWith("/apps/from-repository/preview")) {
        previewCalls += 1;
        // Call 1: tip differs from the declaration → sync is required. Call 2 (after stale + re-check): a new tip again
        // differs from the SYNCED declaration, so a second sync is required — this is where the baseline matters.
        return ok({ commitSha: (previewCalls === 1 ? "b" : "c").repeat(40), manifestDigest: previewCalls === 1 ? "digest-tip-1" : "digest-tip-2", manifest: {}, domainConflicts: [] });
      }
      if (url.endsWith("/apps/7/manifest/sync") && init?.method === "POST") {
        syncBodies.push(JSON.parse(String(init.body)));
        // The first sync succeeds and reports the synced digest. The second sync must use it as the baseline.
        return ok({ manifestDigest: baselineAfterSync });
      }
      if (url.endsWith("/apps") && init?.method === "GET") {
        // After a sync the backend reports the synced declaration digest.
        return ok(syncBodies.length ? [{ ...initial.apps[0], manifestDigest: baselineAfterSync }] : initial.apps);
      }
      if (url.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        if (deployBodies.length === 1) return new Response(JSON.stringify({ failureCode: "CONFIRM_VOLUMES_REMOVAL", volumes: ["data"] }), { status: 409 });
        if (deployBodies.length === 2) return fail("REPO_PREVIEW_STALE");
        return ok({ deployment: { deploymentId: "1", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", isPending: false } });
      }
      return ok({});
    }, { initial, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /同步声明并部署|触发部署/);
    const proceed = () => dialogButton(dom, /继续/);
    // 1) sync (uses the OLD baseline). The digest changed, so the submit STOPS and the origin preview is refetched.
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 1);
    assert.equal(syncBodies[0].expectedManifestDigest, baselineBefore, "first sync uses the pre-sync declaration digest");
    assert.equal(deployBodies.length, 0, "a successful sync never deploys from the stale closure");
    // 2) the user confirms the refreshed preview → deploy (no re-sync: the digest already matches) → volume confirmation.
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    // The preview digest still differs from the declaration, so this click re-syncs; the sync reports the SAME digest
    // the dialog already shows, so the declaration did not change and the deploy proceeds in the same click.
    assert.equal(syncBodies.length, 2);
    assert.equal(syncBodies[1].expectedManifestDigest, baselineAfterSync, "the re-sync uses the synced digest as baseline");
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].manifestDigest, baselineAfterSync, "deploy after sync uses the SYNCED digest");
    assert.ok(proceed(), "volume confirmation shown");
    // 3) confirm → stale.
    await dom.act(async () => { proceed()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 2);
    assert.equal(deployBodies[1].confirmVolumesRemoved, true);
    assert.equal(deployBodies[1].manifestDigest, baselineAfterSync, "the confirmation payload carries the synced digest");
    assert.match(dom.text(), /重新预检分支/, "stale gate is shown");
    // 4) explicit re-check → the declaration has moved again → a SECOND sync is required.
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.match(dom.text(), /cccccccccccc/);
    assert.match(dom.text(), /同步声明并部署/, "second sync required because the tip moved again");
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(syncBodies.length, 3);
    // THE regression: the sync after the re-check must be based on the SYNCED digest, not on the stale pre-sync one that the
    // confirm editor would have carried had it been built from the old closure.
    assert.equal(syncBodies[2].expectedManifestDigest, baselineAfterSync, "the sync after re-check uses the synced digest as baseline");
    assert.notEqual(syncBodies[2].expectedManifestDigest, baselineBefore);
    assert.equal(syncBodies[2].expectedCommitSha, "c".repeat(40));
    // The second sync reports the SAME digest the dialog already shows: the declaration did not change, so the
    // deploy proceeds in the same click.
    assert.equal(deployBodies.length, 3);
    assert.equal(deployBodies[2].manifestDigest, baselineAfterSync);
    assert.equal(deployBodies[2].expectedCommitSha, "c".repeat(40));
  } finally { await dom.unmount(); }
});

test("an in-flight pre-check (started by a source refresh) that succeeds AFTER stale cannot refill the old SHA", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { initial } = staleFixture();
    // Preview #1 succeeds immediately (SHA b). Preview #2 is triggered by a SAME-COMPONENT source refresh while the
    // deploy is in flight, and HANGS. It is released only after the deploy has reported stale, i.e. it is a genuine
    // late response that belonged to the generation in flight when stale hit.
    let releaseSecondPreview!: (value: Response) => void;
    const secondPreview = new Promise<Response>(resolve => { releaseSecondPreview = resolve; });
    let releaseDeploy!: (value: Response) => void;
    const hangingDeploy = new Promise<Response>(resolve => { releaseDeploy = resolve; });
    let previewCalls = 0;
    const deployBodies: { expectedCommitSha?: string }[] = [];
    const fetchMock = async (url: unknown, init?: RequestInit) => {
      const text = String(url);
      const common = commonDeployRoutes(text, init);
      if (common) return common;
      if (text.endsWith("/apps/from-repository/preview")) {
        previewCalls += 1;
        if (previewCalls === 2) return secondPreview;
        return ok({ commitSha: previewCalls === 1 ? "b".repeat(40) : "c".repeat(40), manifestDigest: "digest-old", manifest: {}, domainConflicts: [] });
      }
      if (text.endsWith("/apps/7/deploy") && init?.method === "POST") {
        deployBodies.push(JSON.parse(String(init.body)));
        return hangingDeploy;
      }
      return ok({});
    };
    Object.defineProperty(globalThis, "fetch", { value: fetchMock, configurable: true, writable: true });
    Object.defineProperty(dom.window, "fetch", { value: fetchMock, configurable: true, writable: true });
    const module = await import("../src/components/deployments-manager") as never as { DeploymentsManager?: unknown; default?: { DeploymentsManager?: unknown } };
    const DeploymentsManager = (module.DeploymentsManager ?? module.default?.DeploymentsManager) as { (props: unknown): unknown };
    const props = { initial, permissions, locale: "zh-CN", showHistory: false, declarations: null, portalLinks: {}, selectedId: "7", selectedEnv: "prod" };
    await dom.render(dom.React.createElement(DeploymentsManager, props));
    await dom.settle();
    await openDeployDialog(dom);
    const trigger = () => dialogButton(dom, /触发部署/);
    // 1) First pre-check succeeded: SHA b is shown, submit enabled.
    assert.equal(previewCalls, 1);
    assert.match(dom.text(), /bbbbbbbbbbbb/);
    assert.equal(trigger()?.hasAttribute("disabled"), false);
    // 2) Submit; the deploy hangs.
    await dom.act(async () => { trigger()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(deployBodies.length, 1);
    assert.equal(deployBodies[0].expectedCommitSha, "b".repeat(40));
    // 3) A SAME-COMPONENT source refresh (new `initial` object identity, same content) re-runs the pre-check effect
    //    because the repository object identity changes. Preview #2 hangs.
    // Deep-copy the source rows so the repository object identity changes; a shallow copy would keep the same
    // reference and the pre-check effect (keyed on deployRepository identity) would not re-run.
    const refreshedSources = (initial.codeSources as unknown as Array<Record<string, unknown>>).map(source => ({
      ...source, repository: { ...(source.repository as Record<string, unknown>) },
    }));
    await dom.render(dom.React.createElement(DeploymentsManager, { ...props, initial: { ...initial, codeSources: refreshedSources as never } }));
    await dom.settle(2);
    assert.equal(previewCalls, 2, "the source refresh started a second pre-check");
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit disabled while the second pre-check is pending");
    // 4) Release the deploy → stale. Gate on, old SHA discarded.
    releaseDeploy(fail("REPO_PREVIEW_STALE"));
    await dom.settle();
    assert.match(dom.text(), /重新预检分支/);
    assert.doesNotMatch(dom.text(), /bbbbbbbbbbbb/, "stale SHA discarded");
    // 5) NOW the late second pre-check succeeds with the OLD SHA. It must NOT refill the tip or clear the gate.
    releaseSecondPreview(ok({ commitSha: "b".repeat(40), manifestDigest: "digest-old", manifest: {}, domainConflicts: [] }));
    await dom.settle();
    assert.doesNotMatch(dom.text(), /bbbbbbbbbbbb/, "late in-flight response must not refill the stale SHA");
    assert.match(dom.text(), /重新预检分支/, "gate still requires an explicit re-check");
    assert.equal(trigger()?.hasAttribute("disabled"), true, "submit stays disabled");
    // 6) Only the explicit re-check starts a new generation and yields the new SHA.
    await dom.act(async () => { dialogButton(dom, /重新预检分支/)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await dom.settle();
    assert.equal(previewCalls, 3);
    assert.match(dom.text(), /cccccccccccc/);
    assert.doesNotMatch(dom.text(), /重新预检分支/);
    assert.equal(trigger()?.hasAttribute("disabled"), false);
  } finally { await dom.unmount(); }
});

test("repository A branches hang, the user switches to B, then A resolves: B is never overwritten", async () => {
  const dom = await installAdminDom("http://localhost/deployments?register=" + REPO_A);
  try {
    let releaseA!: (value: Response) => void;
    const aBranches = new Promise<Response>(resolve => { releaseA = resolve; });
    const calls: string[] = [];
    await mount(dom, url => {
      calls.push(url);
      if (url.endsWith("/repositories?forRelease=1")) return ok(repositories([REPO_A, REPO_B]));
      if (url.includes(`/repositories/${REPO_A}/branches`)) return aBranches;
      if (url.includes(`/repositories/${REPO_B}/branches`)) return ok(branches(["main", "dev"]));
      return ok({});
    }, { registerRepository: REPO_A });
    // Repository A is pre-selected (first in the list) and its branch request hangs.
    assert.match(dom.text(), /org\/1111/);
    // Switch to B.
    await dom.select("a-repo", /org\/2222/);
    await dom.settle();
    assert.match(dom.text(), /org\/2222/);
    assert.match(dom.text(), /分支main/, "B default branch is selected");
    // Now A branch list resolves late. It must not replace B branches or re-select A.
    releaseA(ok(branches(["main", "feature-a"])));
    await dom.settle();
    assert.match(dom.text(), /org\/2222/);
    assert.doesNotMatch(dom.text(), /feature-a/, "late A branches must not be applied to B");
    assert.match(dom.text(), /分支main/);
    assert.equal(calls.filter(url => url.includes(`/repositories/${REPO_B}/branches`)).length, 1);
  } finally { await dom.unmount(); }
});

test("a healthy Target whose SHA was never recorded says so instead of claiming it was never healthy", async () => {
  const dom = await installAdminDom("http://localhost/deployments?app=7&env=prod");
  try {
    const { app, initial } = staleFixture();
    const base = { supplierAppId: null, supplierDeploymentRef: null, manifestDigest: null, supplierConsoleUrl: null, failureSummary: null,
      resolvedUrl: null, stateRaw: null, checkedAt: null, isStale: false, isDeploying: false, startedBy: null, createdAt: "2026-12-14T00:00:00.000Z" };
    const deployments = [
      { ...base, deploymentId: "40", appId: "7", envName: "prod", targetId: "1", attemptPhase: "healthy", sourceRevision: null, state: "healthy" },
    ];
    await mount(dom, (url, init) => {
      const common = commonDeployRoutes(url, init);
      if (common) return common;
      if (url.endsWith("/apps/from-repository/preview")) return ok({ commitSha: "b".repeat(40), manifestDigest: "digest-old", manifest: {}, domainConflicts: [] });
      return ok({});
    }, { initial: { ...initial, deployments }, selectedId: "7", selectedEnv: "prod" });
    await openDeployDialog(dom);
    // Healthy record exists, but its SHA was never stored: neither "never healthy" nor "no record" may be claimed.
    assert.match(dom.text(), /该目标最近一次健康部署未记录提交 SHA/);
    assert.doesNotMatch(dom.text(), /尚无一次达到健康状态/);
    assert.doesNotMatch(dom.text(), /该目标暂无部署记录/);
    // And it must not assert that the tip matches what is running (there is no recorded SHA to compare with).
    assert.doesNotMatch(dom.text(), /与当前运行一致/);
  } finally { await dom.unmount(); }
});
