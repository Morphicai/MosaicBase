import { test } from "node:test";
import assert from "node:assert/strict";
import { repositoryManagement, repositoryOnboardingEnrollment, repositoryOnboardingHandoff } from "../src/lib/repository-management";

const origin = "https://admin.example.test";
const prefix = "deploy/repositories";
const id = "168b9320-fca4-4b4c-af20-b104af10aa47";
const writer = { perms: ["platform:deploy:write", "platform:deploy:read"], type: 1 };
const reader = { perms: ["platform:deploy:read"], type: 1 };
const admin = { perms: ["*"], type: 0 };
const token = "fixture-token";

test("shows a protected localized refresh instruction only for an explicitly expired GitHub handoff", async t => {
  const ticket = "a".repeat(43);
  const route = "deploy/onboarding/github-manifest/" + ticket;
  const request = (cookie = "") => new Request(origin + "/api/" + route, { headers: { cookie } });
  let status = 410;
  let failure: unknown = { code: "SETUP_FLOW_EXPIRED", msg: "secret backend detail", data: { ticket } };
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json(failure, { status }));
  for (const [cookie, language, title] of [["", "zh-CN", "GitHub App 创建链接已过期"],
    ["mosaic_admin_locale=en-US", "en", "GitHub App creation link expired"]]) {
    const response = await repositoryOnboardingHandoff(request(cookie), route, admin, token);
    const html = await response.text();
    assert.equal(response.status, 410);
    assert.match(html, new RegExp(`<html lang="${language}">`));
    assert.ok(html.includes(title));
    assert.ok(html.includes("deploy_get_setup"));
    for (const secret of [ticket, token, "secret backend detail"]) assert.ok(!html.includes(secret));
    assert.doesNotMatch(html, /<form|<script/i);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
  }
  for (const [nextStatus, nextFailure] of [[409, { code: 409, msg: "GITHUB_APP_FLOW_STATE_INVALID" }],
    [410, { code: "OTHER_FAILURE", msg: "SETUP_FLOW_EXPIRED" }], [403, { code: "SETUP_FLOW_EXPIRED" }],
    [500, { code: "SETUP_FLOW_EXPIRED" }]] as const) {
    status = nextStatus;
    failure = nextFailure;
    const response = await repositoryOnboardingHandoff(request(), route, admin, token);
    assert.equal(response.status, status >= 500 ? 502 : status);
    assert.equal(await response.text(), "GitHub App handoff unavailable");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  const count = mock.mock.callCount();
  await assert.rejects(repositoryOnboardingHandoff(request(), route, writer, token), { kind: "forbidden" });
  await assert.rejects(repositoryOnboardingHandoff(request(), route, { type: 0, perms: ["platform:deploy:write"] }, token), { kind: "forbidden" });
  assert.equal(mock.mock.callCount(), count);
});

test("rejects a cross-origin write, a read-only grant, and connection management by an operator before contacting Core", async t => {
  const mocked = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected Core call"); });
  const grantPath = prefix + "/" + id + "/grants";
  const connectionPath = prefix + "/connections";
  const request = (path: string, requestOrigin = origin) => new Request(origin + "/api/" + path, {
    method: "POST", headers: { origin: requestOrigin, "Content-Type": "application/json" }, body: "{}",
  });
  await assert.rejects(repositoryManagement(request(grantPath, "https://other.example.test"), grantPath, writer, token, origin), { kind: "forbidden" });
  await assert.rejects(repositoryManagement(request(grantPath), grantPath, reader, token, origin), { kind: "forbidden" });
  await assert.rejects(repositoryManagement(request(connectionPath), connectionPath, writer, token, origin), { kind: "forbidden" });
  assert.equal(mocked.mock.callCount(), 0);
});

test("forwards only supported repository operations and does not accept caller-supplied authorization fields", async t => {
  const mock = t.mock.method(globalThis, "fetch", async (_location, _init) => Response.json({ code: 200, data: { state: "registered" } }));
  const route = prefix + "/" + id + "/grants";
  const request = new Request(origin + "/api/" + route, {
    method: "POST", headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify({ targetId: "4", canPush: true, credentialRef: "attacker-input", remoteRepoId: "8" }),
  });
  assert.deepEqual(await (await repositoryManagement(request, route, writer, token, origin)).json(), { state: "registered" });
  assert.equal(mock.mock.callCount(), 1);
  const call = mock.mock.calls[0].arguments;
  assert.match(String(call[0]), new RegExp("/system/deploy/repositories/" + id + "/grants$"));
  assert.deepEqual(JSON.parse(String((call[1] as RequestInit).body)), { targetId: "4" });
  await assert.rejects(repositoryManagement(new Request(origin), prefix + "/unknown", admin, token, origin), { kind: "notFound" });
});

test("GitHub Manifest onboarding is super-admin only and forwards no caller callback or return origin", async t => {
  const route = prefix + "/github/flows";
  const body = { name: "acme-github", organization: "acme", publicApiUrl: "https://platform.example.test/api", webhookEnabled: false,
    operatorIds: ["2"], adminOrigin: "https://attacker.invalid", credentialRef: "attacker-input" };
  const request = new Request(origin + "/api/" + route, { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await assert.rejects(repositoryManagement(request, route, writer, token, origin), { kind: "forbidden" });
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data: { state: "creating" } }));
  const response = await repositoryManagement(request, route, admin, token, origin);
  assert.deepEqual(await response.json(), { state: "creating" });
  const call = mock.mock.calls[0].arguments;
  assert.match(String(call[0]), /\/system\/deploy\/repositories\/github\/flows$/);
  assert.deepEqual(JSON.parse(String((call[1] as RequestInit).body)), { name: "acme-github", organization: "acme",
    webhookEnabled: false, operatorIds: ["2"] });
});

test("restricts GitHub App archive to the same-origin super administrator", async t => {
  const route = prefix + "/github/flows/" + id;
  const request = (source: string) => new Request(origin + "/api/" + route, { method: "DELETE", headers: { origin: source } });
  const mock = t.mock.method(globalThis, "fetch", async (_location, _init) => Response.json({ code: 200, data: { archived: true } }));
  await assert.rejects(repositoryManagement(request(origin), route, writer, token, origin), { kind: "forbidden" });
  await assert.rejects(repositoryManagement(request("https://other.example.test"), route, admin, token, origin), { kind: "forbidden" });
  assert.equal(mock.mock.callCount(), 0);
  assert.deepEqual(await (await repositoryManagement(request(origin), route, admin, token, origin)).json(), { archived: true });
  const [url, init] = mock.mock.calls[0].arguments;
  assert.ok(String(url).endsWith("/system/deploy/repositories/github/flows/" + id));
  assert.equal((init as RequestInit).method, "DELETE");
});

test("relays credential enrollment only for the current bootstrap super administrator", async t => {
  const route = "deploy/onboarding/enrollments/" + "a".repeat(43);
  const get = new Request(origin + "/api/" + route, { headers: { Cookie: "mosaic_admin_locale=en-US; mosaic-admin-theme=dark" } });
  const style = `style-src 'sha256-${"a".repeat(43)}='`;
  const mock = t.mock.method(globalThis, "fetch", async (_location, init?: RequestInit) => init?.method === "POST"
    ? new Response(null, { status: 303, headers: { Location: origin + "/repositories" } })
    : new Response("<form></form>", { headers: { "Content-Type": "text/html",
      "Content-Security-Policy": `default-src *; ${style}; script-src *; form-action *` } }));
  await assert.rejects(repositoryOnboardingEnrollment(get, route, writer, token, origin), { kind: "forbidden" });
  await assert.rejects(repositoryOnboardingEnrollment(get, route, { type: 0, perms: [] }, token, origin), { kind: "forbidden" });
  const post = (requestOrigin: string) => new Request(origin + "/api/" + route, { method: "POST",
    headers: { Origin: requestOrigin, "Content-Type": "application/x-www-form-urlencoded" }, body: "csrfToken=fixture&credential=test-only" });
  await assert.rejects(repositoryOnboardingEnrollment(post("https://other.example.test"), route, admin, token, origin),
    { kind: "forbidden" });
  await assert.rejects(repositoryOnboardingEnrollment(post("null"), route, admin, token, origin), { kind: "forbidden" });
  assert.equal(mock.mock.callCount(), 0);
  const form = await repositoryOnboardingEnrollment(get, route, admin, token, origin);
  assert.equal(await form.text(), "<form></form>");
  assert.equal(form.headers.get("referrer-policy"), "strict-origin");
  assert.equal(form.headers.get("cache-control"), "no-store");
  assert.equal(form.headers.get("content-security-policy"),
    `default-src 'none'; ${style}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  assert.deepEqual(mock.mock.calls[0].arguments[1]?.headers, { Authorization: "Bearer " + token, "Accept-Language": "en-US", "X-Mosaic-Admin-Theme": "dark" });
  const saved = await repositoryOnboardingEnrollment(post(origin), route, admin, token, origin);
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get("referrer-policy"), "no-referrer");
  assert.equal(saved.headers.get("location"), origin + "/repositories");
  const [url, init] = mock.mock.calls[1].arguments;
  assert.match(String(url), /\/system\/deploy\/onboarding\/enrollments\/[a-z]{43}$/);
  assert.deepEqual(init?.headers, { Authorization: "Bearer " + token, Origin: origin, "Content-Type": "application/x-www-form-urlencoded" });
  assert.equal(init?.redirect, "manual");
  assert.equal(init?.body, "csrfToken=fixture&credential=test-only");
});


test("relays application enrollment for a deploy writer and only accepts the deployments return path", async t => {
  const route = "deploy/application-secret-enrollments/" + "b".repeat(43);
  const get = new Request(origin + "/api/" + route);
  await assert.rejects(repositoryOnboardingEnrollment(get, route, reader, token, origin), { kind: "forbidden" });
  let redirect = origin + "/repositories";
  const mock = t.mock.method(globalThis, "fetch", async (_url, init?: RequestInit) => init?.method === "POST"
    ? new Response(null, { status: 303, headers: { Location: redirect } })
    : new Response("<form></form>", { headers: { "Content-Type": "text/html" } }));
  assert.equal((await repositoryOnboardingEnrollment(get, route, writer, token, origin)).status, 200);
  const submit = () => repositoryOnboardingEnrollment(new Request(origin + "/api/" + route, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: "csrfToken=test-only&credential=test-only",
  }), route, writer, token, origin);
  assert.equal((await submit()).status, 502);
  redirect = origin + "/deployments";
  assert.equal((await submit()).headers.get("location"), redirect);
  const [url] = mock.mock.calls[0].arguments;
  assert.match(String(url), /\/system\/deploy\/application-secret-enrollments\/[a-z]{43}$/);
});

test("allows only authorized same-origin GitHub recovery actions and preserves a safe installation error", async t => {
  const flow = "deploy/repositories/github/flows/" + id;
  const make = (suffix: string, requestOrigin = origin) => new Request(origin + "/api/" + flow + suffix, {
    method: "POST", headers: { Origin: requestOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ installationId: "77", publicApiUrl: "https://ignored.test/api", adminOrigin: "https://ignored.test" }),
  });
  let denied = false;
  const calls = t.mock.method(globalThis, "fetch", async (_url, _init) => denied
    ? Response.json({ code: 403, msg: "GITHUB_APP_PERMISSIONS_INSUFFICIENT", data: { raw: "private fixture detail" } }, { status: 403 })
    : Response.json({ code: 200, data: { id } }));
  for (const action of ["/creation", "/cancel", "/verify-installation"]) {
    await assert.rejects(repositoryManagement(make(action), flow + action, writer, token, origin), { kind: "forbidden" });
    await assert.rejects(repositoryManagement(make(action, "https://other.test"), flow + action, admin, token, origin), { kind: "forbidden" });
  }
  assert.equal(calls.mock.callCount(), 0);
  for (const action of ["/creation", "/cancel", "/verify-installation"])
    assert.equal((await repositoryManagement(make(action), flow + action, admin, token, origin)).headers.get("cache-control"), "no-store");
  assert.equal((calls.mock.calls[0].arguments[1] as RequestInit).body, undefined);
  assert.equal((calls.mock.calls[1].arguments[1] as RequestInit).body, undefined);
  assert.deepEqual(JSON.parse(String((calls.mock.calls[2].arguments[1] as RequestInit).body)), { installationId: "77" });
  denied = true;
  await assert.rejects(repositoryManagement(make("/verify-installation"), flow + "/verify-installation", admin, token, origin),
    { kind: "forbidden", failureCode: "GITHUB_APP_PERMISSIONS_INSUFFICIENT" });
});
