#!/usr/bin/env node
/**
 * Real-provider acceptance test. It deliberately separates two credential
 * planes:
 *
 * - AUTH0_PROVISIONER_* only prepares resources bearing `morphix-e2e`.
 * - The returned Auth0 application secret is immediately written through the
 *   platform Credential API, never read by Auth Runtime from this environment.
 *
 * Start an isolated optimus-api first, then run:
 *   dotenv -e .env.auth-e2e.local -- node scripts/auth-provider-real-e2e.mjs
 *
 * Set AUTH_E2E_PROVIDERS=auth0,supabase once the Supabase values are present.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { config as loadEnv } from "dotenv";
import { chromium } from "playwright";

loadEnv({ path: process.env.AUTH_E2E_ENV_FILE || ".env.auth-e2e.local" });
// Local convenience only: provisioning credentials stay in their separate,
// ignored file. CI supplies the same variables via Actions Secrets instead.
if (!process.env.CI) loadEnv({ path: ".env.auth-provisioning.local" });

const apiOrigin = required("AUTH_E2E_API_ORIGIN").replace(/\/$/, "");
const providers = new Set((process.env.AUTH_E2E_PROVIDERS || "auth0").split(",").map((value) => value.trim()).filter(Boolean));

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required Auth E2E environment variable: ${name}`);
  return value;
}

async function json(url, init = {}) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.code && body.code !== 200) {
    throw new Error(`${init.method || "GET"} ${new URL(url).pathname} failed: ${body.msg || body.message || response.status}`);
  }
  return body.data ?? body;
}

function authorization(token) {
  return { Authorization: token, "content-type": "application/json" };
}

/**
 * Create a disposable Supabase user through GoTrue's Admin API when an E2E
 * provisioner key is available. That key is deliberately restricted to this
 * test process: the browser receives only the Publishable Key and Auth Runtime
 * continues to validate the resulting JWT through JWKS.
 *
 * Without a provisioner key, a caller can still point the test at an existing
 * dedicated test account by providing AUTH_E2E_SUPABASE_TEST_EMAIL/PASSWORD.
 */
async function provisionSupabaseTestUser(url) {
  const provisionerKey = process.env.SUPABASE_E2E_PROVISIONER_SECRET_KEY;
  if (!provisionerKey) {
    return {
      email: required("AUTH_E2E_SUPABASE_TEST_EMAIL"),
      password: required("AUTH_E2E_SUPABASE_TEST_PASSWORD"),
      cleanup: async () => {},
    };
  }

  const email = `morphix-e2e-supabase-${randomBytes(12).toString("hex")}@testing.invalid`;
  const password = `Aa1!MorphixE2e-${randomBytes(24).toString("base64url")}#Z9`;
  const response = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: provisionerKey,
      Authorization: `Bearer ${provisionerKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      app_metadata: { managed_by: "morphix-e2e", purpose: "real-provider-e2e" },
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.id) {
    throw new Error(`Supabase E2E test-user provisioning failed: ${body.msg || body.message || response.status}`);
  }

  return {
    email,
    password,
    cleanup: async () => {
      const deleted = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(body.id)}`, {
        method: "DELETE",
        headers: { apikey: provisionerKey, Authorization: `Bearer ${provisionerKey}` },
      });
      if (!deleted.ok) {
        throw new Error(`Supabase E2E test-user cleanup failed: ${deleted.status}`);
      }
    },
  };
}

async function auth0ManagementToken() {
  const domain = required("AUTH0_DOMAIN");
  const response = await fetch(`https://${domain}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_id: required("AUTH0_PROVISIONER_CLIENT_ID"),
      client_secret: required("AUTH0_PROVISIONER_CLIENT_SECRET"),
      audience: `https://${domain}/api/v2/`,
      grant_type: "client_credentials",
    }),
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) throw new Error(`Auth0 Management token failed: ${body.error_description || response.status}`);
  return body.access_token;
}

async function auth0Api(path, token, init = {}) {
  const response = await fetch(`https://${required("AUTH0_DOMAIN")}/api/v2/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers || {}) },
  });
  const body = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Auth0 ${init.method || "GET"} /api/v2/${path} failed: ${body.message || body.error || response.status}`);
  return body;
}

async function provisionAuth0() {
  const token = await auth0ManagementToken();
  const callback = `${apiOrigin}/api/auth/callback`;
  const appName = "morphix-e2e-platform";
  const connectionName = process.env.AUTH_E2E_AUTH0_DATABASE_CONNECTION || "morphix-e2e-db";
  const clients = await auth0Api("clients?per_page=100", token);
  let client = clients.find((row) => row.name === appName);
  if (!client) {
    client = await auth0Api("clients", token, {
      method: "POST",
      body: JSON.stringify({
        name: appName,
        app_type: "regular_web",
        callbacks: [callback],
        allowed_logout_urls: [apiOrigin],
        web_origins: [apiOrigin],
        client_metadata: { managed_by: "morphix-e2e", purpose: "real-provider-e2e" },
        jwt_configuration: { alg: "RS256", lifetime_in_seconds: 36000 },
      }),
    });
  } else {
    client = await auth0Api(`clients/${client.client_id}`, token, {
      method: "PATCH",
      body: JSON.stringify({
        callbacks: [callback],
        allowed_logout_urls: [apiOrigin],
        web_origins: [apiOrigin],
        jwt_configuration: { alg: "RS256", lifetime_in_seconds: 36000 },
      }),
    });
  }
  const rotated = await auth0Api(`clients/${client.client_id}/rotate-secret`, token, { method: "POST" });
  assert.ok(rotated.client_secret, "Auth0 test application secret was not returned after rotation");

  const connections = await auth0Api("connections?strategy=auth0&per_page=100", token);
  let connection = connections.find((row) => row.name === connectionName);
  if (!connection) {
    connection = await auth0Api("connections", token, {
      method: "POST",
      body: JSON.stringify({
        name: connectionName,
        strategy: "auth0",
        metadata: { managed_by: "morphix-e2e", purpose: "real-provider-e2e" },
      }),
    });
  }
  await auth0Api(`connections/${connection.id}/clients`, token, {
    method: "PATCH",
    body: JSON.stringify([
      { client_id: client.client_id, status: true },
      { client_id: required("AUTH0_PROVISIONER_CLIENT_ID"), status: true },
    ]),
  });

  const email = process.env.AUTH_E2E_AUTH0_TEST_EMAIL || "morphix-e2e-user@testing.invalid";
  const password = process.env.AUTH_E2E_AUTH0_TEST_PASSWORD || `Aa1!MorphixE2e-${randomBytes(24).toString("base64url")}#Z9`;
  const users = await auth0Api(`users-by-email?email=${encodeURIComponent(email)}`, token);
  if (users[0]) {
    await auth0Api(`users/${encodeURIComponent(users[0].user_id)}`, token, {
      method: "PATCH",
      body: JSON.stringify({ password }),
    });
    if (!users[0].email_verified) {
      await auth0Api(`users/${encodeURIComponent(users[0].user_id)}`, token, {
        method: "PATCH",
        body: JSON.stringify({ email_verified: true }),
      });
    }
  } else {
    await auth0Api("users", token, {
      method: "POST",
      body: JSON.stringify({ connection: connectionName, email, password, email_verified: true, verify_email: false, app_metadata: { managed_by: "morphix-e2e" } }),
    });
  }
  return { clientId: client.client_id, clientSecret: rotated.client_secret, connectionName, email, password };
}

async function platformAdminToken() {
  const status = await json(`${apiOrigin}/api/setup/status`);
  if (!status.isInitialized) {
    await json(`${apiOrigin}/api/setup/initialize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: required("AUTH_E2E_ADMIN_ACCOUNT"), password: required("AUTH_E2E_ADMIN_PASSWORD") }),
    });
  }
  const response = await fetch(`${apiOrigin}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account: required("AUTH_E2E_ADMIN_ACCOUNT"), password: required("AUTH_E2E_ADMIN_PASSWORD"), captchaId: "auth-e2e", verifyCode: "1234" }),
  });
  const body = await response.json();
  if (!response.ok || body.code !== 200 || !body.data?.accessToken) throw new Error(`Platform admin login failed: ${body.msg || response.status}`);
  return body.data.accessToken;
}

async function ensureE2ERealm(adminToken) {
  const headers = authorization(adminToken);
  const summary = await json(`${apiOrigin}/api/auth/control/summary`, { headers });
  let domain = summary.identityDomains.find((row) => row.domainKey === "auth-e2e-users");
  if (!domain) domain = await json(`${apiOrigin}/api/auth/control/identity-domains`, {
    method: "POST", headers, body: JSON.stringify({ domainKey: "auth-e2e-users", name: "Auth real-provider E2E users" }),
  });
  let realm = summary.realms.find((row) => row.realmKey === "auth-e2e");
  if (!realm) realm = await json(`${apiOrigin}/api/auth/control/realms`, {
    method: "POST", headers, body: JSON.stringify({ realmKey: "auth-e2e", name: "Auth real-provider E2E", identityDomainId: String(domain.identityDomainId) }),
  });
  await json(`${apiOrigin}/api/auth/control/identity-domains/${encodeURIComponent(domain.domainKey)}/link-policy`, {
    method: "POST", headers, body: JSON.stringify({ policy: {
      version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: [], unverifiedEmailAction: "independent",
    } }),
  });
  await json(`${apiOrigin}/api/auth/control/realms/${encodeURIComponent(realm.realmKey)}`, {
    method: "POST", headers, body: JSON.stringify({ publicConfig: { completionRedirectUri: `${apiOrigin}/api/auth/session` } }),
  });
  return realm;
}

async function ensurePlatformConnection(adminToken, { connectionKey, driverKey, credentialPayload, publicConfig, isDefault }) {
  const headers = authorization(adminToken);
  const realm = await ensureE2ERealm(adminToken);
  const [summary, testConnections] = await Promise.all([
    json(`${apiOrigin}/api/auth/control/summary`, { headers }),
    json(`${apiOrigin}/api/auth/control/connections/test`, { headers }),
  ]);
  let connection = [...summary.connections, ...testConnections].find((row) => row.connectionKey === connectionKey);
  let credentialRef = connection?.credentialRef;
  if (credentialPayload) {
    if (credentialRef) {
      await json(`${apiOrigin}/api/auth/credentials/${encodeURIComponent(credentialRef)}/rotate`, { method: "POST", headers, body: JSON.stringify({ payload: credentialPayload }) });
    } else {
      const created = await json(`${apiOrigin}/api/auth/credentials`, { method: "POST", headers, body: JSON.stringify({ payload: credentialPayload }) });
      credentialRef = created.credentialRef;
    }
  }
  if (!connection) {
    connection = await json(`${apiOrigin}/api/auth/control/connections`, {
      method: "POST",
      headers,
      body: JSON.stringify({ connectionKey, driverKey, resourceKind: "test", ...(credentialRef ? { credentialRef } : {}), publicConfig }),
    });
  }
  else await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connection.connectionKey)}/configuration`, {
    method: "POST", headers, body: JSON.stringify({ publicConfig }),
  });
  const existingBinding = summary.bindings.find((row) => String(row.realmId) === String(realm.realmId) && String(row.connectionId) === String(connection.connectionId));
  if (!existingBinding) {
    try {
      await json(`${apiOrigin}/api/auth/control/realms/${encodeURIComponent(realm.realmKey)}/connections`, { method: "POST", headers, body: JSON.stringify({ connectionId: String(connection.connectionId), isDefault }) });
    } catch (error) {
      // Test bindings stay out of the normal topology summary. Re-running an
      // isolated E2E should reuse an existing binding rather than fail here.
      if (!(error instanceof Error) || !error.message.includes("already bound")) throw error;
    }
  }
  await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connection.connectionKey)}/status`, { method: "POST", headers, body: JSON.stringify({ enabled: true }) });
  return connection;
}

async function apiAuth0Login(context, { connectionKey, email, password }) {
  const started = await json(`${apiOrigin}/api/auth/realms/auth-e2e/begin`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ connectionKey }),
  });
  assert.equal(started.kind, "redirect");
  assert.ok(started.authorizationUrl, "Auth0 begin must return a reviewed redirect");
  const page = await context.newPage();
  await page.goto(started.authorizationUrl, { waitUntil: "domcontentloaded" });
  if (await page.locator("#username").isVisible()) {
    await page.locator("#username").fill(email);
    await page.locator("#password").fill(password);
    await Promise.all([
      page.waitForURL(`${apiOrigin}/api/auth/session`, { timeout: 30000 }),
      page.getByRole("button", { name: "Continue", exact: true }).click(),
    ]);
  }
  await page.waitForURL(`${apiOrigin}/api/auth/session`, { timeout: 30000 });
  return page;
}

async function assertAuth0ApiLogin({ connectionKey, email, password, adminToken }) {
  const browser = await chromium.launch({ headless: true, ...(process.env.AUTH_E2E_CHROMIUM_EXECUTABLE ? { executablePath: process.env.AUTH_E2E_CHROMIUM_EXECUTABLE } : {}) });
  try {
    const context = await browser.newContext();
    const page = await apiAuth0Login(context, { connectionKey, email, password });
    const firstSession = await (await context.request.get(`${apiOrigin}/api/auth/session`)).json();
    assert.equal(firstSession.data?.authenticated, true, "Auth0 callback must establish a platform session");
    assert.ok(firstSession.data?.user?.userId, "Auth0 session must contain an internal user id");
    const cookies = await context.cookies();
    for (const name of ["clientAccessToken", "clientRefreshToken"]) {
      const cookie = cookies.find((item) => item.name === name);
      assert.ok(cookie?.httpOnly, `${name} must be HttpOnly`);
    }
    const refreshed = await (await context.request.post(`${apiOrigin}/api/auth/session/refresh`)).json();
    assert.equal(refreshed.code, 200, "Platform refresh must succeed");
    const logout = await (await context.request.post(`${apiOrigin}/api/auth/session/logout`)).json();
    assert.equal(logout.code, 200, "Platform logout must succeed");
    const afterLogout = await (await context.request.get(`${apiOrigin}/api/auth/session`)).json();
    assert.equal(afterLogout.data?.authenticated, false, "Old platform Cookie must be rejected after logout");

    // A fresh session must be rejected immediately when an administrator uses
    // the Connection kill switch. Re-enable it after assertion so a failed
    // test never leaves the e2e tenant unusable for the next run.
    const revokedContext = await browser.newContext();
    const revokedPage = await apiAuth0Login(revokedContext, { connectionKey, email, password });
    const secondSession = await (await revokedContext.request.get(`${apiOrigin}/api/auth/session`)).json();
    assert.equal(secondSession.data?.user?.userId, firstSession.data.user.userId, "Returning Auth0 subject must retain the same platform user");
    await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connectionKey)}/status`, {
      method: "POST",
      headers: authorization(adminToken),
      body: JSON.stringify({ enabled: false }),
    });
    // The Portal's own 401 cleanup can navigate its page while this assertion
    // runs. Use the same browser context's Cookie directly against the API so
    // the assertion observes the session state rather than that UI redirect.
    try {
      const afterDisable = await (await revokedContext.request.get(`${apiOrigin}/api/auth/session`)).json();
      assert.equal(afterDisable.data?.authenticated, false, "Connection disable must revoke active platform sessions");
    } finally {
      await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connectionKey)}/status`, {
        method: "POST", headers: authorization(adminToken), body: JSON.stringify({ enabled: true }),
      });
    }
    await revokedPage.close();
    await revokedContext.close();
  } finally {
    await browser.close();
  }
}

async function runAuth0() {
  const admin = await platformAdminToken();
  console.log("Auth0 E2E: provisioning test resources");
  const app = await provisionAuth0();
  console.log("Auth0 E2E: configuring platform Connection");
  const connection = await ensurePlatformConnection(admin, {
    connectionKey: process.env.AUTH_E2E_AUTH0_CONNECTION_KEY || "auth0-e2e-database",
    driverKey: "generic-oidc",
    credentialPayload: { clientSecret: app.clientSecret },
    publicConfig: {
      issuer: `https://${required("AUTH0_DOMAIN")}/`,
      clientId: app.clientId,
      redirectUri: `${apiOrigin}/api/auth/callback`,
      connection: app.connectionName,
    },
    isDefault: false,
  });
  console.log("Auth0 E2E: verifying API callback, session, logout and revocation");
  await assertAuth0ApiLogin({ connectionKey: connection.connectionKey, email: app.email, password: app.password, adminToken: admin });
  console.log("✓ Auth0 real-provider browser E2E passed");
}

async function runSupabase() {
  const url = required("AUTH_E2E_SUPABASE_URL").replace(/\/$/, "");
  const publishableKey = required("AUTH_E2E_SUPABASE_PUBLISHABLE_KEY");
  const admin = await platformAdminToken();
  const testUser = await provisionSupabaseTestUser(url);
  try {
    const connection = await ensurePlatformConnection(admin, {
      connectionKey: process.env.AUTH_E2E_SUPABASE_CONNECTION_KEY || "supabase-e2e",
      driverKey: "supabase-jwks",
      publicConfig: { issuer: `${url}/auth/v1`, jwksUrl: `${url}/auth/v1/.well-known/jwks.json`, audience: process.env.AUTH_E2E_SUPABASE_AUDIENCE || "authenticated" },
      isDefault: false,
    });
    const browser = await chromium.launch({ headless: true, ...(process.env.AUTH_E2E_CHROMIUM_EXECUTABLE ? { executablePath: process.env.AUTH_E2E_CHROMIUM_EXECUTABLE } : {}) });
    try {
      const context = await browser.newContext();
      const signIn = await fetch(`${url}/auth/v1/token?grant_type=password`, {
        method: "POST", headers: { apikey: publishableKey, "content-type": "application/json" },
        body: JSON.stringify({ email: testUser.email, password: testUser.password }),
      });
      const upstream = await signIn.json().catch(() => ({}));
      if (!signIn.ok || !upstream.access_token) throw new Error(`Supabase test sign-in failed: ${upstream.message || signIn.status}`);
      const signInThroughPlatform = async () => {
        const begun = await context.request.post(`${apiOrigin}/api/auth/realms/auth-e2e/begin`, { data: { connectionKey: connection.connectionKey } });
        const started = await begun.json();
        assert.equal(started.code, 200, "Supabase platform begin must succeed");
        const completed = await context.request.post(`${apiOrigin}/api/auth/transactions/${encodeURIComponent(started.data.transactionId)}/complete`, { data: { accessToken: upstream.access_token } });
        const result = await completed.json();
        assert.equal(result.code, 200, "Supabase platform exchange must succeed");
        return (await context.request.get(`${apiOrigin}/api/auth/session`)).json();
      };
      const firstSession = await signInThroughPlatform();
      assert.equal(firstSession.data?.authenticated, true, "Supabase exchange must establish a platform Cookie session");
      assert.ok(firstSession.data?.user?.userId, "Supabase exchange must resolve an internal user");
      const cookies = await context.cookies(apiOrigin);
      assert.ok(cookies.find((item) => item.name === "clientAccessToken")?.httpOnly, "Supabase platform access Cookie must be HttpOnly");
      const refreshed = await (await context.request.post(`${apiOrigin}/api/auth/session/refresh`)).json();
      assert.equal(refreshed.code, 200, "Supabase platform refresh must succeed");
      const logout = await (await context.request.post(`${apiOrigin}/api/auth/session/logout`)).json();
      assert.equal(logout.code, 200, "Supabase platform logout must succeed");
      const afterLogout = await (await context.request.get(`${apiOrigin}/api/auth/session`)).json();
      assert.equal(afterLogout.data?.authenticated, false, "Old Supabase platform Cookie must be rejected after logout");

      // A second external login proves that disabling this Connection revokes
      // its freshly issued Platform session immediately, just as it does for
      // OIDC connections. Re-enable in finally to preserve the E2E tenant.
      const secondSession = await signInThroughPlatform();
      assert.equal(secondSession.data?.user?.userId, firstSession.data.user.userId, "Returning Supabase subject must retain the same platform user");
      await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connection.connectionKey)}/status`, {
        method: "POST",
        headers: authorization(admin),
        body: JSON.stringify({ enabled: false }),
      });
      try {
        const afterDisable = await (await context.request.get(`${apiOrigin}/api/auth/session`)).json();
        assert.equal(afterDisable.data?.authenticated, false, "Connection disable must revoke active Supabase sessions");
      } finally {
        await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connection.connectionKey)}/status`, {
          method: "POST",
          headers: authorization(admin),
          body: JSON.stringify({ enabled: true }),
        });
      }
    } finally {
      await browser.close();
    }
  } finally {
    await testUser.cleanup();
  }
  console.log("✓ Supabase real-provider exchange E2E passed");
}

if (providers.has("auth0")) await runAuth0();
if (providers.has("supabase")) await runSupabase();
if (!providers.size || [...providers].some((provider) => provider !== "auth0" && provider !== "supabase")) throw new Error("AUTH_E2E_PROVIDERS only supports auth0,supabase");
