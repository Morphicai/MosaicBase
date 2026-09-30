import { test } from "node:test";
import assert from "node:assert/strict";
import { createOptimusClient } from "../index";

function http(user: string) {
  const requests: Array<{ method: string; url: string; body?: unknown }> = [];
  return {
    requests,
    async get(url: string) { requests.push({ method: "get", url }); return { code: 200, data: { username: user, userId: user } }; },
    async post(url: string, body?: unknown) {
      requests.push({ method: "post", url, body });
      if (url.includes("/begin")) return { code: 200, data: { transactionId: `${user}-tx`, expiresAt: "2030-01-01", kind: "credential-request" } };
      if (url.includes("/complete")) return { code: 200, data: { user: { username: user, userId: user } } };
      return { code: 200, data: null };
    },
  };
}

test("business clients isolate configuration and storage namespaces", async () => {
  const firstHttp = http("first");
  const secondHttp = http("second");
  const first = createOptimusClient({ appId: "first-app", http: firstHttp as any });
  const second = createOptimusClient({ appId: "second-app", http: secondHttp as any });
  assert.notEqual(first.http, second.http);
  assert.notEqual(first.localStorage, second.localStorage);
  assert.equal(firstHttp.requests.length, 0);
});

test("business SDK has no Auth API or provider bridge", () => {
  const client = createOptimusClient();
  assert.equal("auth" in client, false);
  assert.equal("article" in client, true);
});
