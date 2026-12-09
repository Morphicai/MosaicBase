import { test } from "node:test";
import assert from "node:assert/strict";
import { repositoryManagement } from "../src/lib/repository-management";

const origin = "https://admin.example.test";
const prefix = "deploy/repositories";
const id = "168b9320-fca4-4b4c-af20-b104af10aa47";
const writer = { perms: ["platform:deploy:write", "platform:deploy:read"], type: 1 };
const reader = { perms: ["platform:deploy:read"], type: 1 };
const admin = { perms: ["*"], type: 0 };
const token = "fixture-token";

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

test("GitHub Manifest onboarding is super-admin only and derives the return origin on the server", async t => {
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
    publicApiUrl: "https://platform.example.test/api", webhookEnabled: false, operatorIds: ["2"], adminOrigin: origin });
});
