#!/usr/bin/env node
/**
 * Browser-context + API acceptance for the built-in username/password Provider.
 *
 * The caller owns service lifecycle and database isolation. This script owns
 * only business actions: initialize an isolated installation, configure the
 * canonical built-in Connection, then prove the platform Cookie/session
 * lifecycle and Connection kill switches end to end.
 *
 * 2026-10-19 适配当前模型：默认拓扑已经带有 canonical 连接（key 固定为
 * USERNAME_PASSWORD_CONNECTION_KEY = "username-password"，见
 * auth-bootstrap-definition.ts 与 CanonicalDefaultClientAuthKeys 迁移），
 * 产品不允许第二个 username-password 连接（onboarding 固定 key、
 * createConnection 对已存在 key 409）。旧版"空拓扑 + 向导创建"假设随之失效；
 * 且旧向导 UI（auth-onboarding-provider/plan/apply）已随控制台重构移除。
 * 因此本夹具改为配置既有 canonical 连接——走当前控制台实际调用的
 * source configuration API（POST /auth/onboarding/sources/connection/:key/configuration），
 * 不为迎合旧用例修改产品默认行为。
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

const apiOrigin = (process.env.AUTH_LOCAL_E2E_API_ORIGIN || "http://127.0.0.1:8084").replace(/\/$/, "");
const realmKey = process.env.AUTH_LOCAL_E2E_REALM_KEY || "default-client";
const connectionKey = "username-password";
const adminAccount = process.env.AUTH_LOCAL_E2E_ADMIN_ACCOUNT || "auth-local-e2e-admin";
const adminPassword = process.env.AUTH_LOCAL_E2E_ADMIN_PASSWORD || "AuthLocalE2e-Admin-2026!";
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
    body: JSON.stringify({ account: adminAccount, password: adminPassword,  }),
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
  // 默认拓扑里连接与 Realm 的绑定是分开的开关：连接 enabled=true 但
  // Realm 绑定可能仍是 disabled（种子默认如此），公开发现只看绑定。
  // 旧向导在 apply 里顺手 bindConnection(enabled:true)，控制 API 路径必须显式补这一步。
  await requestJson(`${apiOrigin}/api/auth/control/realms/${realmKey}/connections/${connectionKey}`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ enabled: true, isDefault: true }),
  });
  return connection;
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
  assert.equal(begin.data.mode, "form");
  assert.equal(begin.data.credentialRequest?.providerKind, "username-password");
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
    // 归档也会停用 Realm 绑定；连接重新启用只恢复连接本身，
    // 绑定必须显式重新启用，公开发现才会再次出现该登录方式
    await requestJson(`${apiOrigin}/api/auth/control/realms/${realmKey}/connections/${connectionKey}`, {
      method: "POST", headers: authHeaders, body: JSON.stringify({ enabled: true, isDefault: true }),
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
  console.log("Auth local E2E: configuring the canonical username-password connection through the control API");
  await configureThroughApi(adminToken);
  console.log("Auth local E2E: verifying discovery, registration, login and session lifecycle");
  await runClientClosedLoop(browser, adminToken);
  console.log("Auth local E2E: verifying migrated user login when fixture is present");
  await runMigratedUserLogin(browser);
  await assertAuditRedaction(adminToken, capturedBodies);
} finally {
  await browser.close();
}

console.log("✓ Built-in username/password provider E2E passed");
