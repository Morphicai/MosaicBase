import { test } from "node:test";
import assert from "node:assert/strict";
import { createAuthClient, createFetchTransport } from "../client";
import { AuthHttpRequest, AuthHttpTransport, AuthResult, AuthState, AuthUser } from "../types";

const ok = <T>(data: T): AuthResult<T> => ({ data, error: null });
const user: AuthUser = { userId: "user-1", username: "sample" };
const realmKey = "shop";

test("Node import and construction require no browser globals or requests", () => {
  let requests = 0;
  const transport: AuthHttpTransport = { request: async <T>() => { requests++; return ok(null as T); } };
  const client = createAuthClient({ realmKey, transport });
  assert.equal(typeof window, "undefined");
  assert.equal(requests, 0);
  assert.deepEqual(client.getState(), { status: "initializing", user: null, realmKey });
});

test("password login, refresh and logout verify the platform session and emit safe ordered events", async () => {
  let session: AuthState = { status: "anonymous", user: null, realmKey };
  const paths: string[] = [];
  let broadcasts = 0;
  const transport: AuthHttpTransport = {
    request: async <T>(request: { path: string; body?: Record<string, unknown> }) => {
      paths.push(request.path);
      if (request.path.endsWith("/begin")) {
        assert.equal(request.body?.connectionKey, "password");
        return ok({ transactionId: "tx-1", kind: "credential-request" } as T);
      }
      if (request.path.includes("/complete")) {
        assert.deepEqual(request.body, { identifierKind: "email", identifier: "sample@example.com", password: "private-password" });
        session = { status: "authenticated", user, realmKey };
        return ok({ user } as T);
      }
      if (request.path === "/auth/session") return ok({ authenticated: session.status === "authenticated", user: session.user, realmKey } as T);
      if (request.path === "/auth/session/refresh") return ok(null as T);
      if (request.path === "/auth/session/logout") { session = { status: "anonymous", user: null, realmKey }; return ok(null as T); }
      throw new Error(`Unexpected path: ${request.path}`);
    },
  };
  const listeners = new Set<() => void>();
  const client = createAuthClient({
    realmKey, transport,
    initialConfig: { realmKey, name: "Shop", version: "1", methods: [{ connectionKey: "password", kind: "password", interaction: "credential-request", displayName: "Password", displayOrder: 0 }] },
    invalidation: {
      publish: () => { broadcasts++; },
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
  });
  const events: string[] = [];
  const unsubscribe = client.onAuthStateChange((event, state) => {
    events.push(event);
    assert.equal(JSON.stringify(state).includes("private-password"), false);
  });
  assert.equal((await client.getUser()).data?.user, null);
  const signedIn = await client.signInWithPassword({ identifier: { kind: "email", value: "sample@example.com" }, password: "private-password" });
  assert.deepEqual(signedIn.data?.user, user);
  assert.equal(client.getState().status, "authenticated");
  await Promise.all([client.refreshSession(), client.refreshSession()]);
  assert.equal(paths.filter((path) => path === "/auth/session/refresh").length, 1);
  assert.equal((await client.signOut()).data?.success, true);
  assert.equal(client.getState().status, "anonymous");
  assert.deepEqual(events, ["INITIALIZED", "INITIALIZED", "SIGNED_IN", "SESSION_REFRESHED", "SIGNED_OUT"]);
  assert.equal(broadcasts, 3);
  unsubscribe();
  client.dispose();
  assert.equal(listeners.size, 0);
});

test("method discovery selects the first available Google Connection or an explicit Connection", async () => {
  const requests: string[] = [];
  const config = { realmKey, name: "Shop", version: "1", methods: [
    { connectionKey: "google-second", kind: "google" as const, interaction: "redirect" as const, displayName: "Google B", displayOrder: 20 },
    { connectionKey: "google-first", kind: "google" as const, interaction: "redirect" as const, displayName: "Google A", displayOrder: 10 },
  ] };
  const client = createAuthClient({ realmKey, transport: {
    request: async <T>(request: { path: string; body?: Record<string, unknown> }) => {
      if (request.path.endsWith("/public-config")) return ok(config as T);
      requests.push(String(request.body?.connectionKey));
      return ok({ transactionId: "tx", kind: "redirect", authorizationUrl: "https://provider.example/authorize" } as T);
    },
  } });
  assert.deepEqual((await client.getConfig()).data?.methods.map((method) => method.connectionKey), ["google-second", "google-first"]);
  assert.equal((await client.beginRedirect({ kind: "google" })).error, null);
  assert.equal((await client.beginRedirect({ kind: "google", connectionKey: "google-second" })).error, null);
  assert.equal((await client.beginRedirect({ kind: "google", connectionKey: "missing" })).error?.code, "method_unavailable");
  assert.deepEqual(requests, ["google-first", "google-second"]);
});

test("network failure never reports sign-out or trusts an old user for authorization", async () => {
  const initialState: AuthState = { status: "authenticated", user, realmKey };
  const transport = createFetchTransport({
    apiBaseUrl: "https://api.example.test/api",
    fetch: async () => { throw new Error("offline"); },
  });
  const client = createAuthClient({ realmKey, transport, initialState });
  const events: string[] = [];
  client.onAuthStateChange((event) => { events.push(event); });
  const result = await client.getUser();
  assert.equal(result.error?.code, "network_error");
  assert.equal(result.error?.retryable, true);
  assert.equal(client.getState().status, "unavailable");
  assert.equal(events.includes("SIGNED_OUT"), false);
});

test("SSR state from another Realm is ignored", () => {
  const client = createAuthClient({
    realmKey: "shop",
    transport: { request: async <T>() => ok(null as T) },
    initialState: { status: "authenticated", user, realmKey: "another-realm" },
  });
  assert.equal(client.getState().status, "initializing");
  assert.equal(client.getState().user, null);
});

test("transport preserves a server link_required code without treating it as a session", async () => {
  const transport = createFetchTransport({
    apiBaseUrl: "https://api.example.test/api",
    fetch: async () => ({ ok: false, status: 409, json: async () => ({ statusCode: 409, code: "link_required", message: "Account proof required" }) } as Response),
  });
  const result = await transport.request({ method: "POST", path: "/auth/transactions/tx/complete" });
  assert.equal(result.data, null);
  assert.deepEqual(result.error, { code: "link_required", message: "Account proof required", status: 409, retryable: false });
});

test("pending link completion requires the existing platform session and never exposes a provider token", async () => {
  const paths: string[] = [];
  const client = createAuthClient({ realmKey, transport: {
    request: async <T>(request: AuthHttpRequest) => {
      paths.push(request.path);
      if (request.path === "/auth/links/pending") return ok({ required: true } as T);
      if (request.path === "/auth/links/pending/complete") return ok({ linked: true, userId: "user-1" } as T);
      if (request.path === "/auth/session") return ok({ authenticated: true, user, realmKey } as T);
      throw new Error(`Unexpected path: ${request.path}`);
    },
  } });
  assert.equal((await client.getPendingLink()).data?.required, true);
  assert.deepEqual((await client.completePendingLink()).data?.user, user);
  assert.deepEqual(paths, ["/auth/links/pending", "/auth/links/pending/complete", "/auth/session"]);
});

test("contact ownership methods use the platform Auth API without provider-specific inputs", async () => {
  const requests: AuthHttpRequest[] = [];
  const client = createAuthClient({ realmKey, transport: {
    request: async <T>(request: AuthHttpRequest) => {
      requests.push(request);
      if (request.path === "/auth/identifiers") return ok([{ id: "1", kind: "email", maskedValue: "u***@example.com" }] as T);
      if (request.path.endsWith("/claims")) return ok({ claimId: "claim-1", expiresInSeconds: 300 } as T);
      if (request.path.includes("/confirm")) return ok({ kind: "email" } as T);
      if (request.path.includes("/unbind")) return ok({ unbound: true } as T);
      if (request.path.endsWith("/disputes")) return ok({ submitted: true } as T);
      throw new Error(`Unexpected path: ${request.path}`);
    },
  } });
  assert.equal((await client.listIdentifiers()).data?.[0].maskedValue, "u***@example.com");
  assert.equal((await client.beginIdentifierClaim({ kind: "email", value: "user@example.com" })).data?.claimId, "claim-1");
  assert.equal((await client.confirmIdentifierClaim({ claimId: "claim-1", code: "12345678", replaceIdentifierId: "1" })).data?.kind, "email");
  assert.equal((await client.unbindIdentifier("1")).data?.unbound, true);
  assert.equal((await client.openIdentifierDispute({ kind: "phone", value: "+14155550100" })).data?.submitted, true);
  assert.deepEqual(requests.map((item) => item.path), [
    "/auth/identifiers", "/auth/identifiers/claims", "/auth/identifiers/claims/claim-1/confirm",
    "/auth/identifiers/1/unbind", "/auth/identifiers/disputes",
  ]);
  assert.deepEqual(requests[2].body, { code: "12345678", replaceIdentifierId: "1" });
});
