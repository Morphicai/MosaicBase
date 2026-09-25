#!/usr/bin/env node
/**
 * Real-provider acceptance test. It deliberately separates two credential
 * planes:
 *
 * - AUTH0_PROVISIONER_* only prepares resources bearing `morphix-e2e`.
 * - The returned Auth0 application secret is immediately written through the
 *   platform Credential API, never read by Auth Runtime from this environment.
 *
 * Start an isolated optimus-api + optimus-next first, then run:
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
const portalOrigin = required("AUTH_E2E_PORTAL_ORIGIN").replace(/\/$/, "");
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
        allowed_logout_urls: [portalOrigin],
        web_origins: [portalOrigin],
        client_metadata: { managed_by: "morphix-e2e", purpose: "real-provider-e2e" },
        jwt_configuration: { alg: "RS256", lifetime_in_seconds: 36000 },
      }),
    });
  } else {
    client = await auth0Api(`clients/${client.client_id}`, token, {
      method: "PATCH",
      body: JSON.stringify({
        callbacks: [callback],
        allowed_logout_urls: [portalOrigin],
        web_origins: [portalOrigin],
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

async function ensurePlatformConnection(adminToken, { connectionKey, driverKey, credentialPayload, publicConfig, isDefault }) {
  const headers = authorization(adminToken);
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
  const realm = summary.realms.find((row) => row.realmKey === (process.env.NEXT_PUBLIC_OPTIMUS_AUTH_REALM_KEY || "default-client"));
  assert.ok(realm, "The configured Auth Realm does not exist");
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
  await json(`${apiOrigin}/api/auth/control/realms/${encodeURIComponent(realm.realmKey)}`, { method: "POST", headers, body: JSON.stringify({ publicConfig: { completionRedirectUri: `${portalOrigin}/auth/callback` } }) });
  return connection;
}

async function portalAuth0Login(context, { email, password }) {
  const page = await context.newPage();
  await page.goto(`${portalOrigin}/auth?redirect=%2Fprofile`, { waitUntil: "networkidle" });
  const button = page.getByRole("button", { name: "Continue with Auth0", exact: true });
  await button.waitFor({ timeout: 15000 });
  await Promise.all([page.waitForURL(/auth0\.com/, { timeout: 15000 }), button.click()]);
  if (await page.locator("#username").isVisible()) {
    await page.locator("#username").fill(email);
    await page.locator("#password").fill(password);
    await Promise.all([
      page.waitForURL(new RegExp(`${portalOrigin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/auth/callback`), { timeout: 30000 }),
      page.getByRole("button", { name: "Continue", exact: true }).click(),
    ]);
  }
  await page.waitForURL(`${portalOrigin}/profile`, { timeout: 15000 });
  return page;
}

/**
 * `page.waitForFunction(async () => fetch(...))` can observe the Promise
 * before the fetch result settles. Poll an awaited page evaluation instead so
 * the real-provider test only proceeds after the Platform Cookie has taken
 * effect at the Portal origin.
 */
async function waitForPortalSession(page, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 0;
  while (Date.now() < deadline) {
    try {
      lastStatus = await page.evaluate(async () => (await fetch("/api/client-user/me")).status);
    } catch (error) {
      // Successful hosts may navigate after AuthProvider receives the user.
      // The old document is gone, but the new same-origin document can still
      // prove the platform Cookie session. Do not mistake that navigation for
      // a failed exchange.
      if (error instanceof Error && /Execution context was destroyed/.test(error.message)) {
        await page.waitForLoadState("domcontentloaded").catch(() => undefined);
        continue;
      }
      throw error;
    }
    if (lastStatus === 200) return;
    await page.waitForTimeout(200);
  }
  throw new Error(`Platform Cookie session was not established (last /me status: ${lastStatus || "no response"})`);
}

async function assertAuth0PortalLogin({ connectionKey, email, password, adminToken }) {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await portalAuth0Login(context, { email, password });
    const me = await page.evaluate(async () => {
      const response = await fetch("/api/client-user/me");
      return { status: response.status, body: await response.json() };
    });
    assert.equal(me.status, 200, "Portal session /me must succeed");
    assert.ok(me.body.data?.userId, "Portal /me response must contain a user id");
    const cookies = await context.cookies();
    for (const name of ["clientAccessToken", "clientRefreshToken"]) {
      const cookie = cookies.find((item) => item.name === name);
      assert.ok(cookie?.httpOnly, `${name} must be HttpOnly`);
    }
    const refreshed = await page.evaluate(async () => (await fetch("/api/auth/session/refresh", { method: "POST" })).json());
    assert.equal(refreshed.code, 200, "Platform refresh must succeed");
    const logout = await page.evaluate(async () => (await fetch("/api/client-user/logout", { method: "POST" })).json());
    assert.equal(logout.code, 200, "Platform logout must succeed");
    const afterLogout = await page.evaluate(async () => (await fetch("/api/client-user/me")).status);
    assert.equal(afterLogout, 401, "Old platform Cookie must be rejected after logout");

    // A fresh session must be rejected immediately when an administrator uses
    // the Connection kill switch. Re-enable it after assertion so a failed
    // test never leaves the e2e tenant unusable for the next run.
    const revokedContext = await browser.newContext();
    const revokedPage = await portalAuth0Login(revokedContext, { email, password });
    const cookieHeader = (await revokedContext.cookies(apiOrigin))
      .filter((cookie) => ["clientAccessToken", "clientRefreshToken"].includes(cookie.name))
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
    assert.ok(cookieHeader, "Fresh Portal login must create a platform Cookie before revocation");
    await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connectionKey)}/status`, {
      method: "POST",
      headers: authorization(adminToken),
      body: JSON.stringify({ enabled: false }),
    });
    // The Portal's own 401 cleanup can navigate its page while this assertion
    // runs. Use the same browser context's Cookie directly against the API so
    // the assertion observes the session state rather than that UI redirect.
    const afterDisable = await fetch(`${apiOrigin}/api/client-user/me`, { headers: { Cookie: cookieHeader } }).then((response) => response.status);
    assert.equal(afterDisable, 401, "Connection disable must revoke active platform sessions");
    await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connectionKey)}/status`, {
      method: "POST",
      headers: authorization(adminToken),
      body: JSON.stringify({ enabled: true }),
    });
    await revokedPage.close();
    await revokedContext.close();
  } finally {
    await browser.close();
  }
}

async function runAuth0() {
  console.log("Auth0 E2E: provisioning test resources");
  const app = await provisionAuth0();
  console.log("Auth0 E2E: configuring platform Connection");
  const admin = await platformAdminToken();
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
  console.log("Auth0 E2E: verifying Portal login, session, logout and revocation");
  await assertAuth0PortalLogin({ connectionKey: connection.connectionKey, email: app.email, password: app.password, adminToken: admin });
  console.log("✓ Auth0 real-provider browser E2E passed");
}

async function runSupabase() {
  const url = required("AUTH_E2E_SUPABASE_URL").replace(/\/$/, "");
  // The Portal is started separately, so this check makes a missing public
  // browser configuration fail immediately instead of presenting a UI without
  // the Supabase action.
  required("AUTH_E2E_SUPABASE_PUBLISHABLE_KEY");
  const testUser = await provisionSupabaseTestUser(url);
  try {
    const admin = await platformAdminToken();
    const connection = await ensurePlatformConnection(admin, {
      connectionKey: process.env.AUTH_E2E_SUPABASE_CONNECTION_KEY || "supabase-e2e",
      driverKey: "supabase-jwks",
      publicConfig: { issuer: `${url}/auth/v1`, jwksUrl: `${url}/auth/v1/.well-known/jwks.json`, audience: process.env.AUTH_E2E_SUPABASE_AUDIENCE || "authenticated" },
      isDefault: false,
    });
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(`${portalOrigin}/auth`, { waitUntil: "networkidle" });
      await page.locator("#username").fill(testUser.email);
      await page.locator("#password").fill(testUser.password);
      const button = page.getByRole("button", { name: "Continue with Supabase", exact: true });
      await button.waitFor({ timeout: 15000 });
      await button.click();
      await waitForPortalSession(page);
      // Supabase success performs a hard navigation from /auth to /. Let the
      // destination AuthProvider finish its own initial /me reconciliation
      // before deliberately rotating the session below; otherwise that stale
      // in-flight /me can race the rotation and trigger a second refresh.
      await page.waitForURL(`${portalOrigin}/`, { timeout: 15000 });
      await waitForPortalSession(page);
      const me = await page.evaluate(async () => {
        const response = await fetch("/api/client-user/me");
        return { status: response.status, body: await response.json() };
      });
      assert.equal(me.status, 200, "Supabase exchange must establish a platform Cookie session");
      assert.ok(me.body.data?.userId, "Supabase exchange must create or resolve an internal user");
      const cookies = await context.cookies();
      assert.ok(cookies.find((item) => item.name === "clientAccessToken")?.httpOnly, "Supabase platform access Cookie must be HttpOnly");
      const refreshed = await page.evaluate(async () => (await fetch("/api/auth/session/refresh", { method: "POST" })).json());
      assert.equal(refreshed.code, 200, "Supabase platform refresh must succeed");
      await waitForPortalSession(page);
      const logout = await page.evaluate(async () => (await fetch("/api/client-user/logout", { method: "POST" })).json());
      assert.equal(logout.code, 200, "Supabase platform logout must succeed");
      const afterLogout = await page.evaluate(async () => (await fetch("/api/client-user/me")).status);
      assert.equal(afterLogout, 401, "Old Supabase platform Cookie must be rejected after logout");

      // A second external login proves that disabling this Connection revokes
      // its freshly issued Platform session immediately, just as it does for
      // OIDC connections. Re-enable in finally to preserve the E2E tenant.
      await page.goto(`${portalOrigin}/auth`, { waitUntil: "networkidle" });
      await page.locator("#username").fill(testUser.email);
      await page.locator("#password").fill(testUser.password);
      await page.getByRole("button", { name: "Continue with Supabase", exact: true }).click();
      await waitForPortalSession(page);
      const cookieHeader = (await context.cookies(apiOrigin))
        .filter((cookie) => ["clientAccessToken", "clientRefreshToken"].includes(cookie.name))
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");
      assert.ok(cookieHeader, "Fresh Supabase login must create platform Cookies before revocation");
      await json(`${apiOrigin}/api/auth/control/connections/${encodeURIComponent(connection.connectionKey)}/status`, {
        method: "POST",
        headers: authorization(admin),
        body: JSON.stringify({ enabled: false }),
      });
      try {
        const afterDisable = await fetch(`${apiOrigin}/api/client-user/me`, { headers: { Cookie: cookieHeader } }).then((response) => response.status);
        assert.equal(afterDisable, 401, "Connection disable must revoke active Supabase sessions");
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
