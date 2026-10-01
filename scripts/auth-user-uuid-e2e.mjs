#!/usr/bin/env node
/** Reusable CLI acceptance against dev. Credentials must be injected with mx-env. */
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { writeFile } from "node:fs/promises";
import { runCli } from "../packages/optimus-cli/src/cli.mjs";

const realm = "default-client";
const connection = "username-password";
const actor = "uuid-native";
const username = "auth_pilot";
const checks = [];
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
if (!process.env.AUTH_E2E_NATIVE_PASSWORD) throw new Error("Missing AUTH_E2E_NATIVE_PASSWORD");

async function cli(args, body) {
  let output = "";
  const code = await runCli([...args, "--as", actor, "--json", ...(body ? ["--body-stdin"] : [])], {
    env: { ...process.env, OPTIMUS_CLI_ORIGIN: process.env.AUTH_E2E_API_ORIGIN || "http://localhost:8084" },
    stdin: Readable.from(body ? JSON.stringify(body) : ""), stdout: { write: value => { output += value; } },
  });
  const response = JSON.parse(output);
  assert.equal(code, 0, "CLI transport failed");
  assert.equal(response.transportOk, true);
  return response;
}
function checked(label, callback) { callback(); checks.push(label); }
async function session() { const r = await cli(["auth", "session"]); assert.equal(r.businessCode, 200); return r.data; }
async function login() {
  const response = await cli(["auth", "password", "--realm", realm, "--connection", connection,
    "--identifier", username, "--identifier-kind", "username", "--password-env", "AUTH_E2E_NATIVE_PASSWORD"]);
  assert.equal(response.businessCode, 200);
  return session();
}

const config = await cli(["auth", "methods", "--realm", realm]);
checked("published username registration available", () => assert.ok(config.data.methods.some(method => method.connectionKey === connection && method.credentialRequest?.registrationEnabled)));
const registered = await cli(["api", "call", "POST", `/api/auth/realms/${realm}/connections/${connection}/register`], {
  username, password: process.env.AUTH_E2E_NATIVE_PASSWORD, nickname: "Auth Pilot",
});
assert.ok(registered.businessCode === 200 || registered.httpStatus === 409,
  `Registration failed: HTTP ${registered.httpStatus}, code ${registered.businessCode}, ${registered.message || registered.error?.message || ""}`);
const first = await login();
checked("platform session contains a UUID v4 string", () => { assert.equal(first.authenticated, true); assert.equal(typeof first.user.userId, "string"); assert.match(first.user.userId, uuidV4); });
const userId = first.user.userId;
const profile = await cli(["api", "call", "GET", "/api/client-user/profile"]);
checked("business profile uses the same UUID", () => { assert.equal(profile.businessCode, 200); assert.equal(profile.data.userId, userId); });
const refreshed = await cli(["auth", "refresh"]);
checked("refresh succeeds and preserves UUID", () => assert.equal(refreshed.businessCode, 200));
const afterRefresh = await session();
checked("refreshed session keeps UUID", () => assert.equal(afterRefresh.user.userId, userId));
const logout = await cli(["auth", "logout"]);
assert.equal(logout.businessCode, 200);
const afterLogout = await session();
checked("logout removes authenticated state", () => assert.equal(afterLogout.authenticated, false));
const again = await login();
checked("repeat password login reuses UUID", () => assert.equal(again.user.userId, userId));
await cli(["auth", "logout"]);
const result = { status: "passed", realmKey: realm, connectionKey: connection, userId, checks };
if (process.env.AUTH_E2E_REPORT_FILE) await writeFile(process.env.AUTH_E2E_REPORT_FILE, JSON.stringify(result, null, 2), { mode: 0o600 });
console.log(JSON.stringify(result));
