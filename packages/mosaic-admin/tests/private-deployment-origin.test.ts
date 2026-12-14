import assert from "node:assert/strict";
import { test } from "node:test";
import { deployManagement } from "../src/lib/deploy-management";
import { approvedPortalPageLinks } from "../src/lib/delivery-workspace";
import type { ServiceEntry } from "../src/lib/service-management";

const origin = "https://admin.example.test";
const read = { perms: ["platform:deploy:read"] };
const write = { perms: ["platform:deploy:write"] };
const token = "fixture-token";

function request(path: string, method: string, body: unknown, requestOrigin = origin) {
  return new Request(origin + "/api/" + path, {
    method, headers: { Origin: requestOrigin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

test("deployment detail links to enabled page routes using the public Portal origin", () => {
  const origin = "https://portal.example.test";
  const page = { enabled: true, entryType: "zone", declarationOwnerId: 11 } satisfies Partial<ServiceEntry>;
  assert.deepEqual(approvedPortalPageLinks(origin, [
    { ...page, pathPattern: "/marketing/*" },
    { ...page, pathPattern: "/marketing" },
    { ...page, declarationOwnerId: 30, pathPattern: "/docs" },
    { ...page, enabled: false, pathPattern: "/old/*" },
    { ...page, entryType: "none", pathPattern: "/assets/*" },
    { ...page, declarationOwnerId: null, pathPattern: "/other/*" },
    { ...page, pathPattern: "/docs/:group/*" },
    { ...page, pathPattern: "//external.example" },
    { ...page, pathPattern: "/parent/../other" },
  ]), {
    11: ["https://portal.example.test/marketing"],
    30: ["https://portal.example.test/docs"],
  });
  assert.deepEqual(approvedPortalPageLinks(undefined, [{ ...page, pathPattern: "/marketing/*" }]), {});
});

test("retired Target private-origin mutation is absent from the Admin allowlist", async t => {
  const route = "deploy/targets/1/private-origin";
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
  await assert.rejects(deployManagement(request(route, "PUT", {}), route, write, token, origin), { kind: "notFound" });
  assert.equal(mock.mock.callCount(), 0);
});

test("origin preview forwards the selected environment and Target, and projects only domains and the declared origin", async t => {
  const route = "deploy/apps/1/origin-preview";
  const digest = "a".repeat(64);
  const data = { domains: [], origin: "https://[fd00::42]:9443/", manifestDigest: digest };
  const mock = t.mock.method(globalThis, "fetch", async (_url, _init) => Response.json({ code: 200, data: { ...data, proxyAddress: "10.24.0.3" } }));
  const body = { envName: "prod", targetId: "2", manifestDigest: digest };
  const response = await deployManagement(request(route, "POST", { envName: "prod", targetId: "2", expectedManifestDigest: digest, domain: "untrusted.test" }), route, read, token, origin);
  assert.deepEqual(await response.json(), data);
  const [url, init] = mock.mock.calls[0].arguments;
  assert.match(String(url), /\/system\/deploy\/apps\/1\/origin-preview$/);
  assert.deepEqual(JSON.parse(String((init as RequestInit).body)), body);
  // The digest is optional (MCP / older callers), but an malformed one is refused before any upstream request.
  const before = mock.mock.callCount();
  await assert.rejects(deployManagement(request(route, "POST", { envName: "prod", targetId: "2", expectedManifestDigest: "not-a-digest" }), route, read, token, origin), { kind: "validation" });
  assert.equal(mock.mock.callCount(), before, "no upstream request for a malformed digest");
});
