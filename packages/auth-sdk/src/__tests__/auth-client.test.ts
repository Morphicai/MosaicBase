import { test } from "node:test";
import assert from "node:assert/strict";
import { createAuthClient, createFetchTransport } from "../client";
import { AuthHttpRequest, AuthHttpTransport, AuthResult, AuthState, AuthUser } from "../types";

const ok = <T>(data: T): AuthResult<T> => ({ data, error: null });
const user: AuthUser = { userId: "user-1", username: "sample" };
const realmKey = "shop";

test('unspecified login honors the Realm default while explicit path and kind remain exact', async () => {
  const selected: string[] = [];
  const client = createAuthClient({ realmKey, initialConfig: { realmKey, name: 'Shop', version: 'default', defaultConnectionKey: 'preferred', methods: [
    { connectionKey: 'first', kind: 'google', slug: 'google', name: 'Google', icon: 'google', displayOrder: 0, mode: 'redirect' },
    { connectionKey: 'preferred', kind: 'federated', slug: 'oidc', name: 'Default supplier', icon: 'oidc', displayOrder: 10, mode: 'redirect' },
  ] }, transport: { request: async <T>(request: AuthHttpRequest) => {
    selected.push(String(request.body?.connectionKey));
    return ok({ transactionId: 'fixture', mode: 'redirect', authorizationUrl: 'https://supplier.example/authorize' }) as AuthResult<T>;
  } } });
  assert.equal((await client.begin({})).error, null);
  assert.equal((await client.begin({ connectionKey: 'first' })).error, null);
  assert.equal((await client.begin({ kind: 'google' })).error, null);
  assert.deepEqual(selected, ['preferred', 'first', 'first']); client.dispose();
});

test("begins authentication in the registered application of a scoped storefront", async () => {
  const calls: AuthHttpRequest[] = [];
  const client = createAuthClient({
    realmKey: "market-buyers", applicationKey: "market-client",
    initialConfig: { realmKey: "market-buyers", name: "Market", version: "1", defaultConnectionKey: "first",
      methods: [{ connectionKey: "first", kind: "google", slug: "google", name: "Google", icon: "google", displayOrder: 0, mode: "redirect" }] },
    transport: { request: async <T>(request: AuthHttpRequest) => {
      calls.push(request);
      return ok({ transactionId: "fixture", mode: "redirect", authorizationUrl: "https://supplier.example/authorize" }) as AuthResult<T>;
    } },
  });
  await client.begin({ connectionKey: "first" });
  await client.begin({ connectionKey: "corp", realmKey: "separate" });
  assert.deepEqual(calls.map(call => call.body?.applicationKey), ["market-client", undefined]);
  assert.deepEqual(calls.map(call => call.path), ["/auth/realms/market-buyers/begin", "/auth/realms/separate/begin"]);
  client.dispose();
});

test('discovery routes honor the served realmKey and begin against that realm (cross-realm SSO)', async () => {
  const paths: string[] = [];
  const client = createAuthClient({ realmKey, initialConfig: { realmKey, name: 'Shop', version: 'default', defaultConnectionKey: 'first', methods: [
    { connectionKey: 'first', kind: 'google', slug: 'google', name: 'Google', icon: 'google', displayOrder: 0, mode: 'redirect' },
  ] }, transport: { request: async <T>(request: AuthHttpRequest) => {
    paths.push(request.path);
    return ok({ transactionId: 'tx-routed', mode: 'redirect', authorizationUrl: 'https://supplier.example/authorize' }) as AuthResult<T>;
  } } });
  // 发现应答的 realmKey 与本入口 Realm 不同:begin 必须打到目标 Realm,且不查本地 config
  const routed = await client.begin({ connectionKey: 'corp-idp', realmKey: 'corp-app' });
  assert.equal(routed.error, null);
  // 同 Realm 声明仍走本入口 Realm
  const same = await client.begin({ connectionKey: 'first', realmKey });
  assert.equal(same.error, null);
  assert.deepEqual(paths, ['/auth/realms/corp-app/begin', '/auth/realms/shop/begin']);
  client.dispose();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

type SessionResponse = { authenticated: boolean; user: AuthUser | null; realmKey: string | null };

for (const outcome of ["anonymous", "unavailable"] as const) {
  test(`cross-tab invalidation starts a fresh read and ignores an old signed-in response after ${outcome}`, async () => {
    const oldResponse = deferred<AuthResult<SessionResponse>>();
    const freshResponse = deferred<AuthResult<SessionResponse>>();
    let reads = 0;
    let invalidate = () => {};
    const client = createAuthClient({
      realmKey,
      initialState: { status: "authenticated", user, realmKey },
      transport: {
        request: <T>(request: AuthHttpRequest) => {
          assert.equal(request.path, "/auth/session");
          reads += 1;
          return (reads === 1 ? oldResponse.promise : freshResponse.promise) as Promise<AuthResult<T>>;
        },
      },
      invalidation: {
        publish: () => {},
        subscribe: (listener) => { invalidate = listener; return () => {}; },
      },
    });
    const events: string[] = [];
    const unsubscribe = client.onAuthStateChange((event) => { events.push(event); });
    try {
      const oldRead = client.getUser();
      invalidate();
      assert.equal(reads, 2, "The invalidation must not reuse the pending old request");
      const freshRead = client.getUser();
      assert.equal(reads, 2, "Reads after invalidation must share the fresh request");
      freshResponse.resolve(outcome === "anonymous"
        ? ok({ authenticated: false, user: null, realmKey: null })
        : { data: null, error: { code: "network_error", message: "offline", status: null, retryable: true } });
      const result = await freshRead;
      assert.equal(client.getState().status, outcome);
      assert.equal(events.includes("SIGNED_OUT"), outcome === "anonymous");
      assert.equal(result.error?.code, outcome === "unavailable" ? "network_error" : undefined);

      oldResponse.resolve(ok({ authenticated: true, user, realmKey }));
      await oldRead;
      assert.equal(client.getState().status, outcome, "An old success cannot restore a stale session");
      if (outcome === "anonymous") assert.equal(client.getState().user, null);
      assert.equal(events.includes("SIGNED_IN"), false);
    } finally {
      unsubscribe();
      client.dispose();
    }
  });
}

test("an old failed read cannot overwrite the signed-in result of cross-tab invalidation", async () => {
  const oldResponse = deferred<AuthResult<SessionResponse>>();
  const freshResponse = deferred<AuthResult<SessionResponse>>();
  let reads = 0;
  let invalidate = () => {};
  const client = createAuthClient({
    realmKey,
    initialState: { status: "anonymous", user: null, realmKey },
    transport: {
      request: <T>() => {
        reads += 1;
        return (reads === 1 ? oldResponse.promise : freshResponse.promise) as Promise<AuthResult<T>>;
      },
    },
    invalidation: {
      publish: () => {},
      subscribe: (listener) => { invalidate = listener; return () => {}; },
    },
  });
  try {
    const oldRead = client.getUser();
    invalidate();
    assert.equal(reads, 2);
    const freshRead = client.getUser();
    freshResponse.resolve(ok({ authenticated: true, user, realmKey }));
    await freshRead;
    assert.equal(client.getState().status, "authenticated");
    oldResponse.resolve({ data: null, error: { code: "network_error", message: "offline", status: null, retryable: true } });
    await oldRead;
    assert.equal(client.getState().status, "authenticated");
    assert.deepEqual(client.getState().user, user);
  } finally {
    client.dispose();
  }
});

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
        return ok({ transactionId: "tx-1", mode: "form" } as T);
      }
      if (request.path.includes("/complete")) {
        assert.deepEqual(request.body, { values: { identifierKind: "email", identifier: "sample@example.com", password: "private-password" } });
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
    initialConfig: { realmKey, name: "Shop", version: "1", methods: [{ connectionKey: "password", kind: "password", slug: "username-password", icon: "username-password", mode: "form", name: "Password", displayOrder: 0 }] },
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
    { connectionKey: "google-second", kind: "google" as const, slug: "google", icon: "google", mode: "redirect" as const, name: "Google B", displayOrder: 20 },
    { connectionKey: "google-first", kind: "google" as const, slug: "google", icon: "google", mode: "redirect" as const, name: "Google A", displayOrder: 10 },
  ] };
  const client = createAuthClient({ realmKey, transport: {
    request: async <T>(request: { path: string; body?: Record<string, unknown> }) => {
      if (request.path.endsWith("/public-config")) return ok(config as T);
      requests.push(String(request.body?.connectionKey));
      return ok({ transactionId: "tx", mode: "redirect", authorizationUrl: "https://provider.example/authorize" } as T);
    },
  } });
  assert.deepEqual((await client.getConfig()).data?.methods.map((method) => method.connectionKey), ["google-second", "google-first"]);
  assert.equal((await client.beginRedirect({ kind: "google" })).error, null);
  assert.equal((await client.beginRedirect({ kind: "google", connectionKey: "google-second" })).error, null);
  assert.equal((await client.beginRedirect({ kind: "google", connectionKey: "missing" })).error?.code, "method_unavailable");
  assert.deepEqual(requests, ["google-first", "google-second"]);
});

test("an exact redirect ID works for an adapter-defined kind without sending its name", async () => {
  const calls: AuthHttpRequest[] = [];
  const client = createAuthClient({ realmKey, initialConfig: { realmKey, name: 'Shop', version: '2', methods: [
    { connectionKey: 'company-b', kind: 'corporate-sso', slug: 'corporate-sso', icon: 'custom', mode: 'redirect', name: 'Company B', displayOrder: 20 },
    { connectionKey: 'company-a', kind: 'corporate-sso', slug: 'corporate-sso', icon: 'custom', mode: 'redirect', name: 'Company A', displayOrder: 10 },
    { connectionKey: 'password', kind: 'password', slug: 'username-password', icon: 'username-password', mode: 'form', name: 'Password', displayOrder: 0 },
  ] }, transport: { request: async <T>(request: AuthHttpRequest) => { calls.push(request); return ok({ mode: 'redirect', transactionId: 'tx', authorizationUrl: 'https://supplier.example/authorize' } as T); } } });
  assert.equal((await client.beginRedirect({ connectionKey: 'company-b' })).error, null);
  assert.deepEqual(calls[0].body, { connectionKey: 'company-b' });
  assert.equal((await client.beginRedirect({ kind: 'corporate-sso' })).error, null);
  assert.deepEqual(calls[1].body, { connectionKey: 'company-a' });
  assert.equal((await client.beginRedirect({ connectionKey: 'missing' })).error?.code, 'method_unavailable');
  assert.equal((await client.beginRedirect({ connectionKey: 'password' })).error?.code, 'invalid_response');
  assert.equal(calls.length, 3, 'The exact password path may be begun, but a redirect helper must reject its mode');
});

test("generic begin returns the adapter mode without exposing a provider Driver", async () => {
  const requests: AuthHttpRequest[] = [];
  const challenge = { kind: "otp", challengeId: "otp-challenge", status: "pending", expiresAt: new Date(Date.now()+60000).toISOString() };
  const client = createAuthClient({ realmKey, initialConfig: { realmKey, name: "Shop", version: "3", methods: [
    { connectionKey: "apple-path", kind: "apple", slug: "apple", icon: "apple", mode: "redirect", name: "Apple", displayOrder: 0 },
    { connectionKey: "email-path", kind: "email", slug: "email", icon: "email", mode: "form", name: "Email", displayOrder: 1 },
    { connectionKey: "phone-path", kind: "phone", slug: "phone", icon: "phone", mode: "form", name: "Phone", displayOrder: 2 },
  ] }, transport: { request: async <T>(request: AuthHttpRequest) => {
    requests.push(request);
    const key = request.body?.connectionKey;
    return ok({ transactionId: String(key), mode: key === "apple-path" ? "redirect" : "form", authorizationUrl: key === "apple-path" ? "https://provider.example/authorize" : undefined, challenge: key === "phone-path" ? challenge : undefined } as T);
  } } });
  assert.equal((await client.begin({ connectionKey: "apple-path" })).data?.mode, "redirect");
  assert.equal((await client.begin({ connectionKey: "email-path" })).data?.mode, "form");
  assert.deepEqual((await client.begin({ connectionKey: "phone-path" })).data?.challenge, challenge);
  assert.deepEqual(requests.map(request => request.body), [{ connectionKey: "apple-path" }, { connectionKey: "email-path" }, { connectionKey: "phone-path" }]);
});

test("schema registration forwards signUp and confirmation never emits a signed-in event", async () => {
  const calls: AuthHttpRequest[] = [];
  const events: string[] = [];
  const schema = { version: 1 as const, operations: ['signIn', 'signUp'] as Array<'signIn' | 'signUp'>, fields: [
    { id: 'identifier', type: 'text' as const, label: 'Email', required: true },
    { id: 'password', type: 'password' as const, label: 'Password', secret: true, required: true },
  ] };
  const client = createAuthClient({ realmKey, initialConfig: { realmKey, name: 'Shop', version: 'form', methods: [
    { connectionKey: 'email', kind: 'password', slug: 'email', name: 'Email', icon: 'email', mode: 'form', displayOrder: 0, form: schema },
  ] }, transport: { request: async <T>(request: AuthHttpRequest) => {
    calls.push(request);
    if (request.path.endsWith('/begin')) return ok({ mode: 'form', transactionId: 'tx-signup', form: schema } as T);
    if (request.path.endsWith('/complete')) return ok({ verificationRequired: true, message: 'Check your email' } as T);
    throw new Error('Confirmation must not read or establish a session');
  } } });
  client.onAuthStateChange(event => events.push(event));
  const result = await client.registerWithValues({ connectionKey: 'email', values: { identifier: 'new@example.test', password: 'private' } });
  assert.equal(result.error, null);
  assert.deepEqual(calls[0].body, { connectionKey: 'email', operation: 'signUp' });
  assert.deepEqual(calls[1].body, { values: { identifier: 'new@example.test', password: 'private' } });
  assert.deepEqual(result.data, { user: null, verificationRequired: true, message: 'Check your email' });
  assert.deepEqual(events, ['INITIALIZED']);
  assert.equal(JSON.stringify(client.getState()).includes('private'), false);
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


test("password convenience maps schema semantics without imposing field names", async () => {
  const requests: AuthHttpRequest[] = [];
  const form = { version: 1, fields: [{ id: "account", type: "text", label: "Account", semantic: "identifier" }, { id: "passphrase", type: "password", label: "Passphrase", semantic: "password", secret: true }] };
  const client = createAuthClient({ realmKey, transport: { request: async <T>(request: AuthHttpRequest) => {
    requests.push(request);
    if (request.path.endsWith("public-config")) return ok({ realmKey, methods: [{ connectionKey: "email", kind: "custom-email", mode: "form", form }] } as T);
    if (request.path.endsWith("begin")) return ok({ transactionId: "tx", mode: "form", form } as T);
    if (request.path.endsWith("complete")) return ok({ user } as T);
    return ok({ authenticated: true, user, realmKey } as T);
  } } });
  const result = await client.signInWithPassword({ connectionKey: "email", identifier: { kind: "email", value: "fixture@example.com" }, password: "private-password" });
  assert.equal(result.error, null);
  assert.deepEqual(requests.find(request => request.path.endsWith("complete"))?.body, { values: { account: "fixture@example.com", passphrase: "private-password" } });
});

test("challenge progress does not authenticate; completion verifies the platform session", async () => {
  const requests: AuthHttpRequest[] = [], statuses: string[] = [];
  let polls = 0;
  const client = createAuthClient({ realmKey, transport: { request: async <T>(request: AuthHttpRequest) => {
    requests.push(request);
    if (request.path.endsWith("status")) return ok({ kind: "qrcode", challengeId: "qr", status: ++polls === 1 ? "scanned" : "confirmed", expiresAt: new Date(Date.now()+60000).toISOString() } as T);
    if (request.path.endsWith("complete")) return ok({ user } as T);
    return ok({ authenticated: true, user, realmKey } as T);
  } } });
  await new Promise<void>(async resolve => { await client.subscribeChallenge("tx", challenge => { statuses.push(challenge.status); if (challenge.status === "confirmed") resolve(); }, { intervalMs: 250 }); });
  assert.deepEqual(statuses, ["scanned", "confirmed"]); assert.equal(client.getState().user, null);
  assert.equal(requests.some(request => request.path.endsWith("session")), false);
  assert.equal((await client.complete({ transactionId: "tx", values: {} })).data?.user?.userId, user.userId);
  assert.equal(client.getState().status, "authenticated"); client.dispose();
});

test("disposing a challenge subscription ignores an in-flight response", async () => {
  const response = deferred<AuthResult<any>>(); let notifications = 0;
  const client = createAuthClient({ realmKey, transport: { request: <T>() => response.promise as Promise<AuthResult<T>> } });
  const stop = await client.subscribeChallenge("tx", () => { notifications++; });
  stop(); response.resolve(ok({ status: "confirmed" })); await Promise.resolve(); await Promise.resolve();
  assert.equal(notifications, 0); client.dispose();
});


test("registration convenience follows schema semantics and preserves pending verification", async () => {
  const calls: AuthHttpRequest[] = [];
  const form = { version: 1, operations: ["signIn", "signUp"], fields: [{ id: "account", type: "text", label: "Account", semantic: "identifier" }, { id: "passphrase", type: "password", label: "Passphrase", semantic: "password" }] };
  const client = createAuthClient({ realmKey, transport: { request: async <T>(request: AuthHttpRequest) => {
    calls.push(request);
    if (request.path.endsWith("public-config")) return ok({ realmKey, methods: [{ connectionKey: "email", kind: "custom-email", mode: "form", form }] } as T);
    if (request.path.endsWith("begin")) return ok({ transactionId: "tx", mode: "form", form } as T);
    if (request.path.endsWith("complete")) return ok({ verificationRequired: true } as T);
    throw new Error("No native registration endpoint or session read is allowed");
  } } });
  const result = await client.register({ connectionKey: "email", email: "fixture@example.com", password: "private-password" });
  assert.equal(result.data?.user, null); assert.equal(result.data?.verificationRequired, true);
  assert.deepEqual(calls.find(request => request.path.endsWith("begin"))?.body, { connectionKey: "email", operation: "signUp" });
  assert.deepEqual(calls.find(request => request.path.endsWith("complete"))?.body, { values: { account: "fixture@example.com", passphrase: "private-password" } });
});

test('custom login keeps supplier steps opaque and emits sign-in only after platform verification', async () => {
  const requests: AuthHttpRequest[] = [], events: string[] = [];
  const method = { connectionKey: 'custom', kind: 'custom-login', slug: 'custom', name: 'Custom', icon: 'custom', displayOrder: 0, mode: 'custom-ui' as const, ui: { componentKey: 'example-login' } };
  const client = createAuthClient({ realmKey, initialConfig: { realmKey, name: 'Shop', version: 'custom', methods: [method] }, transport: { request: async <T>(request: AuthHttpRequest) => {
    requests.push(request);
    if (request.path.endsWith('/begin')) return ok({ transactionId: 'custom-tx', mode: 'custom-ui', ui: method.ui, transactionToken: 'private-owner' } as T);
    if (request.path.includes('/actions/')) return ok({ data: { supplierDefined: ['review', 'confirm'] }, completionTicket: 'private-ticket' } as T);
    if (request.path.endsWith('/complete')) return ok({ user: { userId: 'untrusted-response-user' } } as T);
    return ok({ authenticated: true, user, realmKey } as T);
  } } });
  client.onAuthStateChange(event => events.push(event));
  const started = await client.begin({ connectionKey: 'custom' });
  assert.equal(started.error, null); assert.equal('transactionToken' in started.data!, false);
  const action = await client.invoke({ transactionId: started.data!.transactionId, action: 'vendor.confirm', values: { vendorSpecific: { choices: [1, 2] } } });
  assert.equal(client.getState().user, null); assert.deepEqual(events, ['INITIALIZED']);
  assert.deepEqual(requests[1].body, { transactionToken: 'private-owner', values: { vendorSpecific: { choices: [1, 2] } } });
  const result = await client.finish({ transactionId: started.data!.transactionId, completionTicket: action.data!.completionTicket! });
  assert.equal(result.data?.user.userId, user.userId); assert.ok(events.includes('SIGNED_IN'));
  assert.equal(JSON.stringify(client.getState()).includes('private-'), false);
  assert.equal((await client.finish({ transactionId: 'custom-tx', completionTicket: 'private-ticket' })).error?.code, 'invalid_response');
});

test('another SDK instance cannot use the first client transaction, and cancellation ignores late actions', async () => {
  const pending = deferred<AuthResult<any>>(); let calls = 0;
  const transport: AuthHttpTransport = { request: async <T>(request: AuthHttpRequest) => {
    calls++;
    if (request.path.endsWith('/public-config')) return ok({ realmKey, methods: [{ connectionKey: 'custom', mode: 'custom-ui', ui: { componentKey: 'example-login' } }] } as T);
    if (request.path.endsWith('/begin')) return ok({ transactionId: 'tx', mode: 'custom-ui', transactionToken: 'owner', ui: { componentKey: 'example-login' } } as T);
    if (request.path.endsWith('/cancel')) return ok({ cancelled: true } as T);
    return pending.promise as Promise<AuthResult<T>>;
  } };
  const first = createAuthClient({ realmKey, transport }), other = createAuthClient({ realmKey, transport });
  await first.begin({ connectionKey: 'custom' }); const before = calls;
  assert.equal((await other.invoke({ transactionId: 'tx', action: 'confirm' })).error?.code, 'invalid_response'); assert.equal(calls, before);
  const flight = first.invoke({ transactionId: 'tx', action: 'confirm' });
  await first.cancel('tx'); pending.resolve(ok({ data: {}, completionTicket: 'late-ticket' }));
  assert.equal((await flight).error?.code, 'invalid_response'); assert.equal(first.getState().user, null);
});


test("a component-ready notification cannot authenticate without a verified platform Session", async () => {
  const events: string[] = [];
  const client = createAuthClient({ realmKey, initialConfig: { realmKey, name: "Shop", version: "custom", methods: [{ connectionKey: "custom", kind: "custom", name: "Custom", slug: "custom", icon: "custom", mode: "custom-ui", ui: { componentKey: "example-login" }, displayOrder: 0 }] }, transport: { request: async <T>(request: AuthHttpRequest) => {
    if (request.path.endsWith("/begin")) return ok({ transactionId: "tx", mode: "custom-ui", transactionToken: "owner", ui: { componentKey: "example-login" } } as T);
    if (request.path.endsWith("/complete")) return ok({ user: { userId: "forged" } } as T);
    return ok({ authenticated: false, user: null, realmKey: null } as T);
  } } });
  client.onAuthStateChange(event => events.push(event)); await client.begin({ connectionKey: "custom" });
  assert.equal((await client.finish({ transactionId: "tx", completionTicket: "ticket" })).error?.code, "invalid_response");
  assert.equal(client.getState().user, null); assert.equal(events.includes("SIGNED_IN"), false);
});

test('discovery routes an enterprise domain and validates the response shape', async () => {
  const requests: AuthHttpRequest[] = [];
  const client = createAuthClient({ realmKey, transport: { request: async <T>(request: AuthHttpRequest) => {
    requests.push(request);
    return ok({ mode: 'sso', realmKey: 'app', connectionKey: 'corp-idp', displayName: 'Corp SSO', enforced: true }) as AuthResult<T>;
  } } });
  const result = await client.discover('alice@corp.com');
  assert.equal(result.error, null);
  assert.deepEqual(result.data, { mode: 'sso', realmKey: 'app', connectionKey: 'corp-idp', displayName: 'Corp SSO', enforced: true });
  assert.deepEqual(requests.map(({ method, path, noStore }) => ({ method, path, noStore })), [{ method: 'POST', path: '/auth/discover', noStore: true }]);
  // 字符串入参等价
  assert.equal((await client.discover('bob@corp.com')).error, null);
  client.dispose();
});

test('discovery rejects malformed responses and blank identifiers client-side', async () => {
  const client = createAuthClient({ realmKey, transport: { request: async <T>() => ok({ mode: 'sso', connectionKey: 'x' }) as AuthResult<T> } });
  const malformed = await client.discover('alice@corp.com');
  assert.equal(malformed.error?.code, 'invalid_response');
  const blank = await client.discover('   ');
  assert.equal(blank.error?.code, 'invalid_request');
  client.dispose();
});
