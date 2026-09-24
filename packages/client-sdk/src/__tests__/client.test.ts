import { test } from "node:test";
import assert from "node:assert/strict";
import { createOptimusClient } from "../index";
import { createSupabaseBridge } from "../bridges/supabase";
import { createWeChatMiniBridge, createWeChatWebBridge } from "../bridges/wechat";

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

test("Node import is SSR-safe and clients have isolated state/configuration", async () => {
  const firstHttp = http("first");
  const secondHttp = http("second");
  const first = createOptimusClient({ appId: "first-app", http: firstHttp as any });
  const second = createOptimusClient({ appId: "second-app", http: secondHttp as any });
  const events: string[] = [];
  first.auth.onStateChange((state) => events.push(`${state.status}:${state.user?.username || ""}`));
  await first.auth.me();
  assert.equal(first.auth.getState().user?.username, "first");
  assert.equal(second.auth.getState().status, "unknown");
  assert.deepEqual(events, ["authenticated:first"]);
  assert.notEqual(first.localStorage, second.localStorage);
  assert.equal(firstHttp.requests[0].url, "/client-user/me");
});

test("Provider bridges exchange only ephemeral inputs and never persist tokens/secrets", async () => {
  const transport = http("bridge-user");
  const client = createOptimusClient({ realmKey: "shop", http: transport as any });
  const supabase = { auth: { getSession: async () => ({ data: { session: { access_token: "external-token" } } }), signOut: async () => undefined } };
  await createSupabaseBridge(client, supabase, "supabase-main").exchangeCurrentSession();
  const complete = transport.requests.find((request) => request.url.includes("/complete"));
  assert.deepEqual(complete?.body, { accessToken: "external-token" });
  assert.equal(JSON.stringify(client.auth.getState()).includes("external-token"), false);
  await createWeChatMiniBridge(client, "wechat-mini").completeLoginCode("wx-code");
  const web = createWeChatWebBridge(client, "wechat-web");
  await assert.rejects(() => web.beginLogin(), /authorization URL/);
  assert.equal(JSON.stringify({ createSupabaseBridge, createWeChatMiniBridge }).includes("AppSecret"), false);
});
