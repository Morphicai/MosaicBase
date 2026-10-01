#!/usr/bin/env node
/**
 * Real-provider acceptance test. It deliberately separates two credential
 * planes:
 *
 * - AUTH0_PROVISIONER_* only prepares resources bearing `morphix-e2e`.
 * - The returned Auth0 application secret is immediately written through the
 *   platform write-only source API, never read by Auth Runtime from this environment.
 *
 * Use the current dev API and run with redacted environment injection:
 *   mx-env run --no-global -f .env.auth-e2e.local -f .env.auth-provisioning.local -- node scripts/auth-provider-real-e2e.mjs
 *
 * Set AUTH_E2E_PROVIDERS=auth0,supabase once the Supabase values are present.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { writeFile } from "node:fs/promises";
import { runCli } from "../packages/optimus-cli/src/cli.mjs";
import { ActorSession } from "../packages/optimus-cli/src/core/actor-session.mjs";
import { Redactor } from "../packages/optimus-cli/src/core/output.mjs";
import { loadTarget } from "../packages/optimus-cli/src/core/target.mjs";
import { chromium } from "playwright";

const apiOrigin = required("AUTH_E2E_API_ORIGIN").replace(/\/$/, "");
const cliEnvironment = { ...process.env, OPTIMUS_CLI_ORIGIN: apiOrigin };
const results = [];
const providers = new Set((process.env.AUTH_E2E_PROVIDERS || "auth0").split(",").map((value) => value.trim()).filter(Boolean));

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required Auth E2E environment variable: ${name}`);
  return value;
}

async function json(url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15000), redirect: "error" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.code && body.code !== 200) {
    throw new Error(`${init.method || "GET"} ${new URL(url).pathname} failed: ${body.msg || body.message || response.status}`);
  }
  return body.data ?? body;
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
  // A reusable dev acceptance must not rotate a shared test RP on every run:
  // all its published paths (including a manually verified Google) share that Secret.
  let secretRotated = false;
  if (!client.client_secret || process.env.AUTH_E2E_ROTATE_AUTH0_SECRET === "true") {
    const rotated = await auth0Api(`clients/${client.client_id}/rotate-secret`, token, { method: "POST" });
    assert.ok(rotated.client_secret, "Auth0 test application secret was not returned after rotation");
    client.client_secret = rotated.client_secret; secretRotated = true;
  }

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
  const prior = users.find(user => user.identities?.some(identity => identity.provider === "auth0" && identity.connection === connectionName));
  if (prior && prior.app_metadata?.managed_by !== "morphix-e2e") throw new Error("Refusing to change a user outside the test provisioning scope");
  if (prior) {
    await auth0Api(`users/${encodeURIComponent(prior.user_id)}`, token, {
      method: "PATCH",
      body: JSON.stringify({ password }),
    });
    if (!prior.email_verified) {
      await auth0Api(`users/${encodeURIComponent(prior.user_id)}`, token, {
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
  return { clientId: client.client_id, clientSecret: client.client_secret, secretRotated, connectionName, email, password };
}


/** Use the existing CLI for all platform mutations and business Session checks. */
async function cli(args, actor = "provider-admin", body) {
  let output = "";
  const code = await runCli([...args, "--as", actor, "--json", ...(body ? ["--body-stdin"] : [])], {
    env: cliEnvironment, stdin: Readable.from(body ? JSON.stringify(body) : ""), stdout: { write(value) { output += value; } },
  });
  const report = JSON.parse(output);
  assert.equal(code, 0, "CLI request transport must succeed");
  return report;
}
async function api(method, path, body, actor) { return cli(["api", "call", method, path], actor, body); }
function passed(report, label) {
  if (report.businessCode !== 200 || report.error) throw new Error(`${label}: HTTP ${report.httpStatus}, business code ${report.businessCode}`);
  console.log(`✓ ${label}`);
  return report.data;
}
async function preparePlatform() {
  const status = passed(await api("GET", "/api/setup/status"), "dev setup status");
  if (!status.isInitialized) passed(await api("POST", "/api/setup/initialize", {
    account: required("AUTH_E2E_ADMIN_ACCOUNT"), password: required("AUTH_E2E_ADMIN_PASSWORD"),
  }), "initialize dev through normal setup");
  passed(await cli(["auth", "admin-login", "--account-env", "AUTH_E2E_ADMIN_ACCOUNT", "--password-env", "AUTH_E2E_ADMIN_PASSWORD", "--captcha-id", "provider-e2e", "--verify-code", "1234"]), "administrator CLI login");
  const summary = passed(await api("GET", "/api/auth/control/summary"), "read current topology");
  let domain = summary.identityDomains.find(row => row.domainKey === "auth-e2e-users");
  if (!domain) domain = passed(await api("POST", "/api/auth/control/identity-domains", { domainKey: "auth-e2e-users", name: "供应商验收用户目录" }), "create test identity directory");
  let realm = summary.realms.find(row => row.realmKey === "auth-e2e");
  if (!realm) realm = passed(await api("POST", "/api/auth/control/realms", { realmKey: "auth-e2e", name: "真实供应商验收", identityDomainId: String(domain.identityDomainId) }), "create explicit test publication project");
  passed(await api("POST", "/api/auth/control/identity-domains/auth-e2e-users/link-policy", { policy: {
    version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: [], trustedPhoneSources: [], unverifiedEmailAction: "independent",
  } }), "set conservative test linking policy");
  passed(await api("POST", "/api/auth/control/realms/auth-e2e", { publicConfig: { completionRedirectUri: `${apiOrigin}/api/auth/session` } }), "set fixed test callback completion");
  return realm;
}
async function bindForTrial(realm, connection) {
  const report = await api("POST", "/api/auth/control/realms/auth-e2e/connections", { connectionId: String(connection.connectionId), enabled: false });
  assert.ok(report.businessCode === 200 || report.httpStatus === 409, "Unpublished trial binding must exist");
  const check = passed(await api("POST", `/api/auth/onboarding/connections/${connection.connectionKey}/check`), "read current Runtime verification");
  if (check.signIn !== "passed") {
    const rejected = await api("POST", `/api/auth/control/realms/auth-e2e/connections/${connection.connectionKey}`, { enabled: true });
    assert.notEqual(rejected.businessCode, 200, "Unverified Runtime version cannot be published");
    console.log("✓ unverified Runtime publication rejected");
  }
}
async function publish(key) {
  passed(await api("POST", `/api/auth/control/realms/auth-e2e/connections/${key}`, { enabled: true, sessionAction: "pause", displayOrder: 0 }), "publish verified path");
}
async function importBrowser(context, actor) {
  const redactor = new Redactor();
  const session = new ActorSession(loadTarget(cliEnvironment), actor, redactor);
  const cookies = (await context.cookies(apiOrigin)).filter(cookie => ["clientAccessToken", "clientRefreshToken"].includes(cookie.name));
  assert.equal(cookies.length, 2, "Callback must set two platform Session Cookies");
  assert.ok(cookies.every(cookie => cookie.httpOnly), "Platform Cookies must be HttpOnly");
  await session.run(async () => {
    for (const cookie of cookies) await session.jar.setCookie(`${cookie.name}=${cookie.value}; Path=/; HttpOnly`, apiOrigin);
  });
}
async function verifySessionLifecycle(key, actor, login, trial, browserContext) {
  const first = await login();
  assert.equal(first.authenticated, true, "Platform Session must be authenticated");
  passed(await cli(["auth", "refresh", "--realm", "auth-e2e"], actor), "platform Session refresh");
  passed(await cli(["auth", "logout", "--realm", "auth-e2e"], actor), "platform logout");
  assert.equal(passed(await cli(["auth", "session"], actor), "read after logout").authenticated, false);
  if (browserContext) {
    const replay = await browserContext.request.get(`${apiOrigin}/api/auth/session`);
    assert.equal((await replay.json()).data?.authenticated, false, "Old browser Cookie must be rejected after CLI logout");
  }
  const second = await login(); assert.equal(String(second.user.userId), String(first.user.userId), "Stable supplier subject must retain the platform userId");
  passed(await api("POST", `/api/auth/control/connections/${key}/status`, { enabled: false, sessionAction: "pause" }), "pause new authentication");
  assert.equal(passed(await cli(["auth", "session"], actor), "read after pause").authenticated, true);
  passed(await cli(["auth", "refresh", "--realm", "auth-e2e"], actor), "refresh after pause");
  assert.notEqual((await cli(["auth", "begin", "--realm", "auth-e2e", "--connection", key], actor)).businessCode, 200);
  passed(await api("POST", `/api/auth/control/connections/${key}/status`, { enabled: false, sessionAction: "revoke" }), "revoke prior platform Sessions");
  assert.equal(passed(await cli(["auth", "session"], actor), "read after revoke").authenticated, false);
  passed(await api("POST", `/api/auth/control/connections/${key}/status`, { enabled: true, sessionAction: "pause" }), "re-enable for a fresh trial");
  await trial();
  const restored = await login(); assert.equal(String(restored.user.userId), String(first.user.userId));
  passed(await cli(["auth", "logout", "--realm", "auth-e2e"], actor), "final logout");
  return first.user.userId;
}
function browserOptions() {
  return { headless: true, ...(process.env.AUTH_E2E_CHROMIUM_EXECUTABLE ? { executablePath: process.env.AUTH_E2E_CHROMIUM_EXECUTABLE } : process.platform === "darwin" ? { channel: "chrome" } : {}) };
}
async function runAuth0(realm) {
  console.log("Auth0: prepare only morphix-e2e-owned supplier resources");
  const app = await provisionAuth0();
  let source = passed(await api("GET", "/api/auth/onboarding/integrations"), "read supplier instances")
    .find(row => row.providerKind === "auth0" && row.publicConfig?.clientId === app.clientId);
  const values = { issuer: `https://${required("AUTH0_DOMAIN")}/`, clientId: app.clientId, clientSecret: app.clientSecret, redirectUri: `${apiOrigin}/api/auth/callback` };
  const managementCredential = { domain: required("AUTH0_DOMAIN"), clientId: required("AUTH0_PROVISIONER_CLIENT_ID"), clientSecret: required("AUTH0_PROVISIONER_CLIENT_SECRET") };
  if (source) {
    const { clientSecret, ...publicValues } = values;
    passed(await api("POST", `/api/auth/onboarding/sources/integration/${source.integrationKey}/configuration`, { displayName: "Auth0 · 数据库验收", values: app.secretRotated || !source.credentialRef ? values : publicValues, managementCredential }), "reuse dedicated test RP runtime config");
    passed(await api("POST", `/api/auth/onboarding/integrations/${source.integrationKey}/status`, { enabled: true, sessionAction: "pause" }), "enable test instance");
  } else source = passed(await api("POST", "/api/auth/onboarding/sources", { providerKind: "auth0", displayName: "Auth0 · 数据库验收", values, managementCredential }), "configure actual Auth0 source").source;
  const directory = passed(await api("GET", `/api/auth/onboarding/integrations/${source.integrationKey}/methods`), "discover methods for the selected Auth0 Application");
  const method = directory.methods.find(row => row.kind === "password" && row.upstreamConfig?.connection === app.connectionName);
  assert.ok(method?.supported && method.upstreamState === "enabled", "Database method must be enabled for the selected application");
  const imported = passed(await api("POST", `/api/auth/onboarding/integrations/${source.integrationKey}/methods/${encodeURIComponent(method.methodKey)}/import`, {}), "import exact Auth0 database path");
  const key = imported.connectionKey;
  passed(await api("POST", `/api/auth/control/connections/${key}/status`, { enabled: true, sessionAction: "pause" }), "enable database path");
  const connection = passed(await api("GET", "/api/auth/control/summary"), "read imported path").connections.find(row => row.connectionKey === key);
  await bindForTrial(realm, connection);
  const browser = await chromium.launch(browserOptions());
  const context = await browser.newContext();
  try {
    const trial = async () => {
      const begun = passed(await api("POST", "/api/auth/trials/realms/auth-e2e/begin", { connectionKey: key }), "admin OIDC trial");
      const page = await context.newPage(); await page.goto(begun.authorizationUrl);
      if (new URL(page.url()).origin !== new URL(apiOrigin).origin) {
        await page.locator("#username").waitFor(); await page.locator("#username").fill(app.email); await page.locator("#password").fill(app.password);
        await page.getByRole("button", { name: "Continue", exact: true }).click();
      }
      await page.waitForURL(url => url.origin === new URL(apiOrigin).origin && url.pathname === "/api/auth/callback");
      assert.ok((await page.locator("body").innerText()).includes("登录方式已验证"));
      passed(await api("POST", `/api/auth/onboarding/connections/${key}/check`), "record actual Auth0 trial evidence"); await page.close();
    };
    await trial(); await publish(key);
    const login = async () => {
      const begin = passed(await cli(["auth", "begin", "--realm", "auth-e2e", "--connection", key], "provider-auth0"), "CLI starts Auth0 OIDC login");
      const page = await context.newPage(); await page.goto(begin.authorizationUrl);
      if (new URL(page.url()).origin !== new URL(apiOrigin).origin) {
        await page.locator("#username").waitFor(); await page.locator("#username").fill(app.email); await page.locator("#password").fill(app.password); await page.getByRole("button", { name: "Continue", exact: true }).click();
      }
      await page.waitForURL(`${apiOrigin}/api/auth/session`); await importBrowser(context, "provider-auth0"); await page.close();
      return passed(await cli(["auth", "session"], "provider-auth0"), "CLI verifies actual Auth0 platform Session");
    };
    const userId = await verifySessionLifecycle(key, "provider-auth0", login, trial, context);
    results.push({ provider: "auth0", method: "database-hosted-oidc", realmKey: realm.realmKey, integrationKey: source.integrationKey, connectionKey: key, userId, verified: true });
  } finally { await browser.close(); }
}
async function runSupabase(realm) {
  const url = required("AUTH_E2E_SUPABASE_URL").replace(/\/$/, "");
  const user = await provisionSupabaseTestUser(url); let key, result;
  try {
    const signIn = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { apikey: required("AUTH_E2E_SUPABASE_PUBLISHABLE_KEY"), "content-type": "application/json" }, body: JSON.stringify({ email: user.email, password: user.password }) });
    const upstream = await signIn.json(); assert.ok(signIn.ok && typeof upstream.access_token === "string", "Actual Supabase password sign-in must return an access assertion");
    const testPaths = passed(await api("GET", "/api/auth/control/connections/test"), "read test-only paths");
    const archivedPaths = passed(await api("GET", "/api/auth/control/connections/archived"), "read archived test paths");
    let connection = [...testPaths, ...archivedPaths].find(row => row.connectionKey === "supabase-e2e");
    const publicConfig = { issuer: `${url}/auth/v1`, jwksUrl: `${url}/auth/v1/.well-known/jwks.json`, audience: process.env.AUTH_E2E_SUPABASE_AUDIENCE || "authenticated" };
    if (!connection) connection = passed(await api("POST", "/api/auth/control/connections", { connectionKey: "supabase-e2e", driverKey: "supabase-jwks", resourceKind: "test", publicConfig }), "create Supabase test assertion path");
    else {
      if (connection.archivedAt) passed(await api("POST", "/api/auth/control/connections/supabase-e2e/restore"), "restore test assertion path");
      passed(await api("POST", "/api/auth/control/connections/supabase-e2e/configuration", { publicConfig }), "configure test assertion source");
    }
    key = connection.connectionKey;
    passed(await api("POST", `/api/auth/control/connections/${key}/status`, { enabled: true, sessionAction: "pause" }), "enable test assertion path");
    await bindForTrial(realm, connection);
    const exchange = async trialOnly => {
      const begun = passed(await api("POST", trialOnly ? "/api/auth/trials/realms/auth-e2e/begin" : "/api/auth/realms/auth-e2e/begin", { connectionKey: key }, trialOnly ? "provider-admin" : "provider-supabase"), trialOnly ? "begin admin Supabase proof trial" : "begin precise Supabase assertion exchange");
      const result = await api("POST", `/api/auth/transactions/${encodeURIComponent(begun.transactionId)}/complete`, { accessToken: upstream.access_token }, "provider-supabase");
      if (trialOnly) { assert.equal(passed(result, "complete actual Supabase proof trial").verified, true); assert.ok(!result.cookieChanges.some(change => change.action === "set" && change.name.startsWith("client"))); return; }
      passed(result, "complete Supabase assertion through verified JWKS");
      return passed(await cli(["auth", "session"], "provider-supabase"), "read Supabase platform Session");
    };
    await exchange(true); await publish(key);
    const userId = await verifySessionLifecycle(key, "provider-supabase", () => exchange(false), () => exchange(true));
    const methods = passed(await cli(["auth", "methods", "--realm", "auth-e2e"], "provider-supabase"), "read public methods");
    assert.ok(!methods.methods.some(row => row.connectionKey === key), "Token assertion test path must not become a frontend email/Google button");
    result = { provider: "supabase", method: "password-to-jwks-assertion", realmKey: realm.realmKey, connectionKey: key, userId, verified: true, upstreamTestUserRemoved: false };
  } finally {
    try {
      if (key) passed(await api("POST", `/api/auth/control/connections/${key}/archive`), "archive test-only Supabase path and revoke prior Sessions");
    } finally { await user.cleanup(); }
    if (result) result.upstreamTestUserRemoved = !!process.env.SUPABASE_E2E_PROVISIONER_SECRET_KEY;
  }
  results.push(result);
}

try {
  assert.ok([...providers].every(provider => ["auth0", "supabase"].includes(provider)), "Supported provider selection: auth0,supabase");
  const realm = await preparePlatform();
  for (const provider of providers) {
    try { if (provider === "auth0") await runAuth0(realm); else await runSupabase(realm); }
    catch (error) { results.push({ provider, verified: false, error: error.message }); process.exitCode = 1; console.error(`${provider} acceptance failed: ${error.message}`); }
  }
  if (process.env.AUTH_E2E_REPORT_FILE) await writeFile(process.env.AUTH_E2E_REPORT_FILE, JSON.stringify({ apiOrigin, results }, null, 2));
  console.log(JSON.stringify({ realProviderAcceptance: results }));
} catch (error) { console.error(`Provider acceptance setup failed: ${error.message}`); process.exitCode = 1; }
