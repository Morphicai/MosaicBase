#!/usr/bin/env node
/**
 * Browser + API acceptance for the built-in username/password Provider.
 *
 * The caller owns service lifecycle and database isolation. This script owns
 * only business actions: initialize an isolated installation, configure the
 * Provider through Auth Console (or the same onboarding API), then prove the
 * platform Cookie/session lifecycle and Connection kill switches end to end.
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

const apiOrigin = (process.env.AUTH_LOCAL_E2E_API_ORIGIN || "http://127.0.0.1:8084").replace(/\/$/, "");
const consoleOrigin = (process.env.AUTH_LOCAL_E2E_CONSOLE_ORIGIN || "http://127.0.0.1:8082").replace(/\/$/, "");
const realmKey = process.env.AUTH_LOCAL_E2E_REALM_KEY || "default-client";
const connectionKey = "username-password";
const adminAccount = process.env.AUTH_LOCAL_E2E_ADMIN_ACCOUNT || "auth-local-e2e-admin";
const adminPassword = process.env.AUTH_LOCAL_E2E_ADMIN_PASSWORD || "AuthLocalE2e-Admin-2026!";
const configureWithConsole = process.env.AUTH_LOCAL_E2E_CONSOLE !== "0";
const artifactDir = process.env.AUTH_LOCAL_E2E_ARTIFACT_DIR || join(tmpdir(), "morphix-auth-local-e2e");
const suffix = randomBytes(8).toString("hex");
const user = {
  username: `local_e2e_${suffix}`,
  password: process.env.AUTH_LOCAL_E2E_USER_PASSWORD || `Local-E2e-${suffix}-A9!`,
  nickname: `Local E2E ${suffix}`,
};

await mkdir(artifactDir, { recursive: true });

function headers(token) {
  return { Authorization: token, "content-type": "application/json" };
}

async function requestJson(url, init = {}) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || (body.code !== undefined && body.code !== 200)) {
    throw new Error(`${init.method || "GET"} ${new URL(url).pathname} failed: ${body.msg || body.message || response.status}`);
  }
  return { response, body, data: body.data ?? body };
}

async function initializeAndLoginAdmin() {
  const status = await requestJson(`${apiOrigin}/api/setup/status`);
  if (!status.data.isInitialized) {
    await requestJson(`${apiOrigin}/api/setup/initialize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account: adminAccount, password: adminPassword }),
    });
  }
  const login = await requestJson(`${apiOrigin}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account: adminAccount, password: adminPassword, captchaId: "auth-local-e2e", verifyCode: "1234" }),
  });
  assert.ok(login.data.accessToken, "Administrator login must return an access token");
  return login.data.accessToken;
}

async function configureThroughApi(adminToken) {
  const authHeaders = headers(adminToken);
  const summary = (await requestJson(`${apiOrigin}/api/auth/control/summary`, { headers: authHeaders })).data;
  let connection = summary.connections.find((item) => item.connectionKey === connectionKey);
  const publicConfig = {
    version: 1,
    loginIdentifiers: ["username"],
    registrationEnabled: true,
    password: { minimumLength: 10, maximumLength: 128 },
    recoveryEnabled: false,
    requireVerifiedIdentifier: false,
  };
  if (connection) {
    await requestJson(`${apiOrigin}/api/auth/control/connections/${connectionKey}/configuration`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ publicConfig }),
    });
  } else {
    const plan = (await requestJson(`${apiOrigin}/api/auth/onboarding/manual/plan`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        providerKind: "username-password",
        connectionKey,
        realmKey,
        input: {
          allowUsername: true,
          allowEmail: false,
          allowPhone: false,
          registrationEnabled: true,
          minimumPasswordLength: 10,
          maximumPasswordLength: 128,
        },
      }),
    })).data;
    const applied = (await requestJson(`${apiOrigin}/api/auth/onboarding/manual/apply`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        runId: plan.runId,
        planVersion: String(plan.plan.version),
        providerKind: "username-password",
        connectionKey,
        realmKey,
        input: {
          allowUsername: true,
          allowEmail: false,
          allowPhone: false,
          registrationEnabled: true,
          minimumPasswordLength: 10,
          maximumPasswordLength: 128,
        },
      }),
    })).data;
    connection = applied.connection;
  }
  await requestJson(`${apiOrigin}/api/auth/control/connections/${connectionKey}/status`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ enabled: true }),
  });
  return connection;
}

async function configureThroughConsole(browser, adminToken, capturedBodies) {
  const summary = (await requestJson(`${apiOrigin}/api/auth/control/summary`, { headers: headers(adminToken) })).data;
  assert.equal(summary.connections.some((item) => item.connectionKey === connectionKey), false,
    "Console onboarding E2E requires a clean topology without username-password");

  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("response", async (response) => {
    if (!response.url().includes("/api/auth/onboarding/")) return;
    const contentType = response.headers()["content-type"] || "";
    if (contentType.includes("application/json")) capturedBodies.push(await response.json().catch(() => ({})));
  });

  await page.goto(consoleOrigin, { waitUntil: "domcontentloaded" });
  await page.getByTestId("login-account-input").fill(adminAccount);
  await page.getByTestId("login-password-input").fill(adminPassword);
  const captcha = page.getByTestId("login-captcha-input");
  if (await captcha.isVisible().catch(() => false)) await captcha.fill("1234");
  await page.getByTestId("login-submit-button").click();
  await page.getByTestId("login-submit-button").waitFor({ state: "hidden", timeout: 20_000 });

  await page.goto(`${consoleOrigin}/#/auth-console`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "身份认证控制台" }).waitFor({ timeout: 30_000 });
  const provider = page.getByTestId("auth-onboarding-provider");
  await provider.waitFor();
  await provider.click();
  await page.locator(".ant-select-item-option", { hasText: "用户名密码（内置）" }).click();
  await page.getByText("密码安全底线由平台固定", { exact: true }).waitFor();

  const minimumControl = page.getByTestId("auth-onboarding-field-minimumPasswordLength");
  const minimum = await minimumControl.evaluate((element) => element.tagName === "INPUT")
    ? minimumControl
    : minimumControl.locator("input");
  await minimum.fill("10");
  const allowPhone = page.getByTestId("auth-onboarding-field-allowPhone");
  if (await allowPhone.getAttribute("aria-checked") === "true") await allowPhone.click();
  const allowEmail = page.getByTestId("auth-onboarding-field-allowEmail");
  if (await allowEmail.getAttribute("aria-checked") === "true") await allowEmail.click();

  const planResponse = page.waitForResponse((response) => response.url().includes("/api/auth/onboarding/manual/plan") && response.request().method() === "POST");
  await page.getByTestId("auth-onboarding-plan").click();
  assert.equal((await planResponse).ok(), true, "Console must create a valid onboarding plan");
  await page.getByTestId("auth-onboarding-preview").waitFor();

  const applyResponse = page.waitForResponse((response) => response.url().includes("/api/auth/onboarding/manual/apply") && response.request().method() === "POST");
  await page.getByTestId("auth-onboarding-apply").click();
  assert.equal((await applyResponse).ok(), true, "Console must apply the onboarding plan");
  await page.getByText(connectionKey, { exact: true }).first().waitFor({ timeout: 20_000 });
  await page.screenshot({ path: join(artifactDir, "auth-console-username-password.png"), fullPage: true });
  await context.close();
}

function assertSafeClientResponse(body, password) {
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes(password), false, "Client response must not echo a password");
  assert.equal(/"(?:accessToken|refreshToken|clientAccessToken|clientRefreshToken)"\s*:/.test(serialized), false,
    "Client response JSON must not contain platform tokens");
  assert.equal(/passwordHash|lookupDigest|encryptedValue/.test(serialized), false,
    "Client response JSON must not contain Auth-owned credential material");
}

async function clientJson(context, method, path, data) {
  const response = await context.request.fetch(`${apiOrigin}${path}`, {
    method,
    ...(data === undefined ? {} : { data }),
  });
  const body = await response.json().catch(() => ({}));
  return { response, body, data: body.data ?? body };
}

async function beginAndComplete(context, identifier, password, identifierKind = "username") {
  const begin = await clientJson(context, "POST", `/api/auth/realms/${realmKey}/begin`, { connectionKey });
  assert.equal(begin.response.ok(), true, "Local-password begin must succeed");
  assert.equal(begin.data.kind, "credential-request");
  assert.equal(begin.data.challenge?.providerKind, "username-password");
  assertSafeClientResponse(begin.body, password);
  const complete = await clientJson(context, "POST", `/api/auth/transactions/${encodeURIComponent(begin.data.transactionId)}/complete`, {
    identifier,
    identifierKind,
    password,
  });
  assert.equal(complete.response.ok(), true, `Local-password complete failed: ${complete.body.msg || complete.response.status()}`);
  assertSafeClientResponse(complete.body, password);
  return complete.data.user;
}

async function assertSessionCookies(context) {
  const cookies = await context.cookies(apiOrigin);
  for (const name of ["clientAccessToken", "clientRefreshToken"]) {
    const cookie = cookies.find((item) => item.name === name);
    assert.ok(cookie, `${name} must be set`);
    assert.equal(cookie.httpOnly, true, `${name} must be HttpOnly`);
  }
}

async function runClientClosedLoop(browser, adminToken) {
  const authHeaders = headers(adminToken);
  const context = await browser.newContext();
  try {
    const methods = await clientJson(context, "GET", `/api/auth/realms/${realmKey}/public-config`);
    const local = methods.data.methods.find((item) => item.connectionKey === connectionKey);
    assert.ok(local, "Discovery must expose the enabled username-password method");
    assert.deepEqual(local.credentialRequest.identifierKinds, ["username"]);
    assert.equal(local.credentialRequest.password.minimumLength, 10);
    assertSafeClientResponse(methods.body, user.password);

    const registration = await clientJson(context, "POST", `/api/auth/realms/${realmKey}/connections/${connectionKey}/register`, user);
    assert.equal(registration.response.ok(), true, `Native registration failed: ${registration.body.msg || registration.response.status()}`);
    assertSafeClientResponse(registration.body, user.password);
    const registeredUserId = String(registration.data.user.userId);
    assert.ok(registeredUserId);
    await assertSessionCookies(context);

    const me = await clientJson(context, "GET", "/api/client-user/me");
    const profile = await clientJson(context, "GET", "/api/client-user/profile");
    assert.equal(me.response.ok(), true);
    assert.equal(profile.response.ok(), true);
    assert.equal(String(me.data.userId), registeredUserId);
    assert.equal(String(profile.data.userId), registeredUserId);
    assert.equal(profile.data.nickname, user.nickname);
    assertSafeClientResponse(profile.body, user.password);

    const refresh = await clientJson(context, "POST", "/api/auth/session/refresh");
    assert.equal(refresh.response.ok(), true, "Platform session refresh must succeed");
    assertSafeClientResponse(refresh.body, user.password);
    await assertSessionCookies(context);

    const logout = await clientJson(context, "POST", "/api/auth/session/logout");
    assert.equal(logout.response.ok(), true, "Logout must succeed");
    const afterLogout = await clientJson(context, "GET", "/api/client-user/me");
    assert.equal(afterLogout.response.status(), 401, "Logged-out Cookie must be rejected");

    const loggedIn = await beginAndComplete(context, user.username, user.password);
    assert.equal(String(loggedIn.userId), registeredUserId, "Login must resolve the same ClientUser created at registration");
    await assertSessionCookies(context);

    await requestJson(`${apiOrigin}/api/auth/control/connections/${connectionKey}/status`, {
      method: "POST", headers: authHeaders, body: JSON.stringify({ enabled: false }),
    });
    const afterDisable = await clientJson(context, "GET", "/api/client-user/me");
    assert.equal(afterDisable.response.status(), 401, "Disabling a Connection must revoke its active session");
    const hidden = await clientJson(context, "GET", `/api/auth/realms/${realmKey}/public-config`);
    assert.equal(hidden.data.methods.some((item) => item.connectionKey === connectionKey), false);

    await requestJson(`${apiOrigin}/api/auth/control/connections/${connectionKey}/status`, {
      method: "POST", headers: authHeaders, body: JSON.stringify({ enabled: true }),
    });
    await beginAndComplete(context, user.username, user.password, "username");

    await requestJson(`${apiOrigin}/api/auth/control/connections/${connectionKey}/archive`, { method: "POST", headers: authHeaders });
    const afterArchive = await clientJson(context, "GET", "/api/client-user/me");
    assert.equal(afterArchive.response.status(), 401, "Archiving a Connection must revoke its active session");
    const archivedMethods = await clientJson(context, "GET", `/api/auth/realms/${realmKey}/public-config`);
    assert.equal(archivedMethods.data.methods.some((item) => item.connectionKey === connectionKey), false);

    const restored = (await requestJson(`${apiOrigin}/api/auth/control/connections/${connectionKey}/restore`, { method: "POST", headers: authHeaders })).data;
    assert.equal(restored.enabled, false, "Restored Connection must remain disabled");
    await requestJson(`${apiOrigin}/api/auth/control/connections/${connectionKey}/status`, {
      method: "POST", headers: authHeaders, body: JSON.stringify({ enabled: true }),
    });
    const restoredMethods = await clientJson(context, "GET", `/api/auth/realms/${realmKey}/public-config`);
    assert.equal(restoredMethods.data.methods.some((item) => item.connectionKey === connectionKey), true,
      "Explicit re-enable after restore must reactivate the bound login method");

    for (const endpoint of ["login", "register", "refresh"]) {
      const legacy = await clientJson(context, "POST", `/api/client-user/${endpoint}`, {});
      assert.equal(legacy.response.status(), 404, `Removed /client-user/${endpoint} must stay unavailable`);
    }
  } finally {
    await context.close();
  }
}

async function runMigratedUserLogin(browser) {
  const identifier = process.env.AUTH_LOCAL_E2E_LEGACY_USERNAME;
  const password = process.env.AUTH_LOCAL_E2E_LEGACY_PASSWORD;
  if (!identifier && !password) return;
  assert.ok(identifier && password, "Both AUTH_LOCAL_E2E_LEGACY_USERNAME and AUTH_LOCAL_E2E_LEGACY_PASSWORD are required");
  const context = await browser.newContext();
  try {
    const loggedIn = await beginAndComplete(context, identifier, password);
    await assertSessionCookies(context);
    const me = await clientJson(context, "GET", "/api/client-user/me");
    assert.equal(me.response.ok(), true);
    assert.equal(String(me.data.userId), String(loggedIn.userId));
    assert.equal(me.data.nickname, "Migrated E2E User");
    assertSafeClientResponse(me.body, password);
  } finally {
    await context.close();
  }
}

async function assertAuditRedaction(adminToken, capturedBodies) {
  const logs = (await requestJson(`${apiOrigin}/api/operation-log/module/auth-onboarding?limit=100`, {
    headers: headers(adminToken),
  })).data;
  const serialized = JSON.stringify({ capturedBodies, logs });
  assert.equal(serialized.includes(user.password), false, "Password must not appear in onboarding responses or audit logs");
  assert.equal(/passwordHash|clientAccessToken|clientRefreshToken/.test(serialized), false,
    "Credential hashes and platform tokens must not appear in onboarding responses or audit logs");
}

const adminToken = await initializeAndLoginAdmin();
const browser = await chromium.launch({ headless: process.env.AUTH_LOCAL_E2E_HEADLESS !== "0" });
const capturedBodies = [];
try {
  if (configureWithConsole) {
    console.log("Auth local E2E: configuring username-password through Auth Console");
    await configureThroughConsole(browser, adminToken, capturedBodies);
  } else {
    console.log("Auth local E2E: configuring username-password through onboarding/control API");
    await configureThroughApi(adminToken);
  }
  console.log("Auth local E2E: verifying discovery, registration, login and session lifecycle");
  await runClientClosedLoop(browser, adminToken);
  console.log("Auth local E2E: verifying migrated user login when fixture is present");
  await runMigratedUserLogin(browser);
  await assertAuditRedaction(adminToken, capturedBodies);
} finally {
  await browser.close();
}

console.log("✓ Built-in username/password Console + API E2E passed");
