import { test } from "node:test";
import assert from "node:assert/strict";
import { createServerAuthClient } from "../server";

test("server clients isolate request Cookies and force no-store session reads", async () => {
  const calls: Array<{ cookie: string | null; cache: RequestCache | undefined }> = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const headers = new Headers(init?.headers);
    const cookie = headers.get("cookie");
    calls.push({ cookie, cache: init?.cache });
    const userId = cookie === "clientAccessToken=one" ? "one" : "two";
    return new Response(JSON.stringify({ code: 200, data: { authenticated: true, realmKey: "shop", user: { userId } } }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  };
  const first = createServerAuthClient({ apiBaseUrl: "https://api.example.test/api", realmKey: "shop", requestHeaders: { cookie: "clientAccessToken=one" }, fetch: fetcher });
  const second = createServerAuthClient({ apiBaseUrl: "https://api.example.test/api", realmKey: "shop", requestHeaders: { Cookie: "clientAccessToken=two" }, fetch: fetcher });
  const [one, two] = await Promise.all([first.getUser(), second.getUser()]);
  assert.equal(one.data?.user?.userId, "one");
  assert.equal(two.data?.user?.userId, "two");
  assert.deepEqual(calls, [
    { cookie: "clientAccessToken=one", cache: "no-store" },
    { cookie: "clientAccessToken=two", cache: "no-store" },
  ]);
  assert.equal("signOut" in first, false);
});

test("server rejects a session from another Realm", async () => {
  const client = createServerAuthClient({
    apiBaseUrl: "https://api.example.test/api", realmKey: "shop", requestHeaders: {},
    fetch: async () => new Response(JSON.stringify({ code: 200, data: { authenticated: true, realmKey: "other", user: { userId: "elsewhere" } } }), { status: 200 }),
  });
  assert.equal((await client.getUser()).data?.user, null);
});
