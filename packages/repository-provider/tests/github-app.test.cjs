const { test } = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, verify } = require("node:crypto");
const {
  assertSupportedGitHubApiVersion,
  convertGitHubAppManifest,
  createGitHubInstallationToken,
  createRepositoryProvider,
  inspectGitHubAppInstallation,
} = require("../dist");

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const appCredential = { kind: "github-app", appId: "12345", installationId: "77", privateKey };
const options = { baseUrl: "https://github.com" };
const sha = "a".repeat(40);
const json = (body, status = 200) => Response.json(body, { status });
const errorCode = code => error => error && error.code === code;

function checkAssertion(headers) {
  const token = headers.authorization.replace(/^Bearer /, "");
  const [header, payload, signature] = token.split(".");
  assert.equal(JSON.parse(Buffer.from(header, "base64url")).alg, "RS256");
  const claims = JSON.parse(Buffer.from(payload, "base64url"));
  assert.equal(claims.iss, "12345");
  assert.ok(claims.exp - claims.iat === 600);
  assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")));
}

test("manifest conversion returns one-time credentials without reflecting secrets into errors", async () => {
  const result = await convertGitHubAppManifest({ ...options, fetch: async (url, init) => {
    assert.equal(String(url), "https://api.github.com/app-manifests/conversion-code/conversions");
    assert.equal(init.method, "POST");
    assert.equal(init.headers.authorization, undefined);
    return json({ id: 12345, slug: "mosaic-acme", client_id: "Iv1.fixture", client_secret: "client-secret",
      pem: privateKey, webhook_secret: "webhook-secret" }, 201);
  } }, "conversion-code");
  assert.equal(result.appId, "12345");
  assert.equal(result.privateKey, privateKey);
  await assert.rejects(convertGitHubAppManifest({ ...options,
    fetch: async () => json({ message: "private-key-must-not-leak" }, 422) }, "conversion-code"),
    error => errorCode("CONFLICT")(error) && !JSON.stringify(error).includes("private-key-must-not-leak"));
  await assert.rejects(convertGitHubAppManifest(options, "short"), errorCode("INVALID_INPUT"));
  const manual = await convertGitHubAppManifest({ ...options, fetch: async () => json({ id: 12345, slug: "mosaic-acme",
    client_id: "Iv1.fixture", client_secret: "client-secret", pem: privateKey, webhook_secret: null }, 201) }, "conversion-code");
  assert.equal(manual.webhookSecret, null);
});

test("installation token uses a scoped RS256 app assertion and installation inspection validates identity", async () => {
  const token = await createGitHubInstallationToken({ ...options, fetch: async (url, init) => {
    assert.equal(String(url), "https://api.github.com/app/installations/77/access_tokens");
    checkAssertion(init.headers);
    assert.deepEqual(JSON.parse(init.body).permissions, { contents: "read", administration: "write", metadata: "read" });
    return json({ token: "ghs_fixture", expires_at: "2026-12-08T08:00:00Z" }, 201);
  } }, appCredential, 1_800_000_000);
  assert.equal(token, "ghs_fixture");
  const installation = await inspectGitHubAppInstallation({ ...options, fetch: async (url, init) => {
    assert.equal(String(url), "https://api.github.com/app/installations/77");
    assert.equal(init.method, "GET");
    checkAssertion(init.headers);
    return new Response(JSON.stringify({ id: 77, app_id: 12345, account: { id: 9, login: "acme", type: "Organization" },
      permissions: { contents: "read", administration: "write", metadata: "read" }, suspended_at: null }),
      { status: 200, headers: { "content-type": "application/json", "x-github-api-version": "2022-11-28" } });
  } }, appCredential);
  assert.deepEqual(installation.account, { id: "9", path: "acme", type: "Organization" });
  assert.equal(installation.suspended, false);
  assert.equal(installation.apiVersion, "2022-11-28");
  assert.doesNotThrow(() => assertSupportedGitHubApiVersion(installation));
  await assert.rejects(inspectGitHubAppInstallation({ ...options, fetch: async () => new Response(JSON.stringify({ id: 78, app_id: 12345,
    account: { id: 9, login: "acme", type: "Organization" }, permissions: { contents: "read", administration: "write", metadata: "read" },
    suspended_at: null }), { status: 200, headers: { "content-type": "application/json" } }) }, appCredential), errorCode("INVALID_RESPONSE"));
  const older = await inspectGitHubAppInstallation({ ...options, fetch: async () => new Response(JSON.stringify({ id: 77, app_id: 12345,
    account: { id: 9, login: "acme", type: "Organization" }, permissions: { contents: "read", administration: "write", metadata: "read" },
    suspended_at: null }), { status: 200, headers: { "content-type": "application/json", "x-github-api-version": "2021-11-15" } }) }, appCredential);
  assert.equal(older.apiVersion, "2021-11-15");
  assert.throws(() => assertSupportedGitHubApiVersion(older), errorCode("REMOTE_REJECTED"));
  const headerless = await inspectGitHubAppInstallation({ ...options, fetch: async () => new Response(JSON.stringify({ id: 77, app_id: 12345,
    account: { id: 9, login: "acme", type: "Organization" }, permissions: { contents: "read", administration: "write", metadata: "read" },
    suspended_at: null }), { status: 200, headers: { "content-type": "application/json" } }) }, appCredential);
  assert.equal(headerless.apiVersion, null);
  assert.doesNotThrow(() => assertSupportedGitHubApiVersion(headerless));
  await assert.rejects(inspectGitHubAppInstallation({ ...options, fetch: async (url, init) => {
    assert.equal(String(url), "https://api.github.com/app/installations/77");
    checkAssertion(init.headers);
    return json({ id: 78, app_id: 12345, account: { id: 9, login: "acme", type: "Organization" },
      permissions: { contents: "read", administration: "write", metadata: "read" }, suspended_at: null });
  } }, appCredential), errorCode("INVALID_RESPONSE"));
});

function repositoryRow() {
  return { id: 5, name: "demo", full_name: "acme/demo", owner: { id: 9, login: "acme", type: "Organization" },
    description: "fixture", private: true, visibility: "private", ssh_url: "git@github.com:acme/demo.git",
    html_url: "https://github.com/acme/demo", default_branch: "main", archived: false };
}

function repositoryFixture(fetchRepository, credential = appCredential) {
  return createRepositoryProvider("github", { ...options, credential: async () => credential, fetch: async (url, init) => {
    const parsed = new URL(url);
    if (parsed.pathname === `/app/installations/${credential.installationId}/access_tokens`) {
      checkAssertion(init.headers);
      return json({ token: "ghs_fixture" }, 201);
    }
    assert.equal(init.headers.authorization, "Bearer ghs_fixture");
    assert.equal(init.headers["x-github-api-version"], "2022-11-28");
    return fetchRepository(parsed, init);
  } });
}

test("a suspended installation is reported distinctly and keeps its code through credential acquisition", async () => {
  const suspended = { ...options, fetch: async () => json({ message: "This installation has been suspended" }, 403) };
  await assert.rejects(createGitHubInstallationToken(suspended, appCredential, 1_800_000_000), errorCode("INSTALLATION_SUSPENDED"));
  // Any other 403 stays a plain permission failure and never carries the supplier body.
  await assert.rejects(createGitHubInstallationToken({ ...options, fetch: async () => json({ message: "body-must-not-leak" }, 403) }, appCredential, 1_800_000_000),
    error => errorCode("FORBIDDEN")(error) && !JSON.stringify(error).includes("body-must-not-leak"));
  // Repository reads reach the same verdict instead of being flattened into an authentication failure.
  const provider = createRepositoryProvider("github", { ...suspended, credential: async () => appCredential });
  await assert.rejects(provider.getNamespace({ id: "9" }), errorCode("INSTALLATION_SUSPENDED"));
});

test("GitHub provider lists only the installed organization and reads branch commits and files by SHA", async () => {
  let repositoryLists = 0;
  const provider = repositoryFixture(async (parsed, init) => {
    assert.notEqual(parsed.pathname, "/installation");
    if (parsed.pathname === "/installation/repositories") {
      if (parsed.searchParams.get("per_page") === "1") {
        assert.equal(parsed.searchParams.get("page"), null);
        return json({ total_count: 2, repositories: [repositoryRow()] });
      }
      assert.equal(parsed.searchParams.get("per_page"), "50");
      assert.equal(parsed.searchParams.get("page"), "1");
      repositoryLists += 1;
      const other = { ...repositoryRow(), id: 6, name: "other", full_name: "other/other",
        owner: { id: 10, login: "other", type: "Organization" } };
      return json({ total_count: 2, repositories: [repositoryRow(), other] });
    }
    if (parsed.pathname === "/repositories/5") return json(repositoryRow());
    if (parsed.pathname === "/repos/acme/demo/branches") return json([{ name: "main", commit: { sha } }]);
    if (parsed.pathname === "/repos/acme/demo/commits") {
      assert.equal(parsed.searchParams.get("sha"), "main");
      return json([{ sha, commit: { message: "First commit\nBody" } }]);
    }
    assert.equal(parsed.pathname, "/repos/acme/demo/contents/mosaic.app.yaml");
    assert.equal(parsed.searchParams.get("ref"), sha);
    assert.equal(init.method, "GET");
    return json({ type: "file", path: "mosaic.app.yaml", encoding: "base64", content: Buffer.from("name: demo\n").toString("base64") });
  });
  assert.deepEqual(await provider.inspectConnection(), { id: "77", username: "acme" });
  assert.deepEqual(await provider.getNamespace({ path: "ACME" }), { id: "9", path: "acme", kind: "organization", parentId: null, depth: 0 });
  await assert.rejects(provider.getNamespace({ path: "other" }), errorCode("NOT_ACCESSIBLE"));
  assert.deepEqual((await provider.listRepositories("9")).items.map(item => item.path), ["acme/demo"]);
  assert.equal(repositoryLists, 1);
  assert.deepEqual((await provider.listBranches("5")).items, [{ name: "main", sha }]);
  assert.deepEqual((await provider.listCommits("5", "main")).items, [{ sha, title: "First commit" }]);
  const file = await provider.readFileAtCommit("5", sha, "mosaic.app.yaml");
  assert.equal(Buffer.from(file.content).toString(), "name: demo\n");
  await assert.rejects(provider.readFileAtCommit("5", "main", "mosaic.app.yaml"), errorCode("INVALID_INPUT"));
});

test("GitHub provider detects empty repositories by default branch rather than repository size", async () => {
  let row = { ...repositoryRow(), size: 0 };
  const provider = repositoryFixture(async parsed => {
    assert.equal(parsed.pathname, "/repositories/5");
    return json(row);
  });
  assert.equal((await provider.getRepository("5")).defaultBranch, "main");
  row = { ...row, default_branch: "" };
  assert.equal((await provider.getRepository("5")).defaultBranch, null);
});

test("GitHub deploy keys are explicitly read-only and revoke by supplier ID", async () => {
  let installed = false;
  const key = { id: 7, title: "mosaic", key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFixture", read_only: true };
  const provider = repositoryFixture(async (parsed, init) => {
    if (parsed.pathname === "/repositories/5") return json(repositoryRow());
    if (parsed.pathname === "/repos/acme/demo/keys") {
      if (init.method === "POST") {
        assert.deepEqual(JSON.parse(init.body), { title: "mosaic", key: key.key, read_only: true });
        installed = true;
        return json(key, 201);
      }
      return json(installed ? [key] : []);
    }
    assert.equal(parsed.pathname, "/repos/acme/demo/keys/7");
    if (init.method === "DELETE") { installed = false; return new Response(null, { status: 204 }); }
    return installed ? json(key) : json({ message: "not found" }, 404);
  });
  const added = await provider.addReadOnlyDeployKey("5", { title: "mosaic", publicKey: key.key });
  assert.deepEqual(added, { id: "7", title: "mosaic", publicKey: key.key, readOnly: true });
  assert.deepEqual(await provider.getDeployKey("5", "7"), added);
  assert.equal((await provider.listDeployKeys("5")).items.length, 1);
  await provider.removeDeployKey("5", "7");
  await assert.rejects(provider.getDeployKey("5", "7"), errorCode("NOT_ACCESSIBLE"));
});

test("GitHub provider keeps the credential installation ID when deriving identity from a repository", async () => {
  const provider = repositoryFixture(async parsed => {
    assert.equal(parsed.pathname, "/installation/repositories");
    assert.equal(parsed.searchParams.get("per_page"), "1");
    return json({ total_count: 1, repositories: [repositoryRow()] });
  }, { ...appCredential, installationId: "78" });
  assert.deepEqual(await provider.inspectConnection(), { id: "78", username: "acme" });
});

test("GitHub provider rejects empty, malformed and personal installation repository responses", async () => {
  const empty = repositoryFixture(async parsed => {
    assert.equal(parsed.pathname, "/installation/repositories");
    return json({ total_count: 0, repositories: [] });
  });
  await assert.rejects(empty.inspectConnection(), errorCode("NOT_ACCESSIBLE"));
  await assert.rejects(empty.getNamespace({ id: "9" }), errorCode("NOT_ACCESSIBLE"));
  await assert.rejects(empty.listRepositories("9"), errorCode("NOT_ACCESSIBLE"));

  const malformed = repositoryFixture(async () => json({ total_count: 1, repositories: [{}] }));
  await assert.rejects(malformed.inspectConnection(), errorCode("INVALID_RESPONSE"));
  const missingRepositories = repositoryFixture(async () => json({ total_count: 1 }));
  await assert.rejects(missingRepositories.getNamespace({ path: "acme" }), errorCode("INVALID_RESPONSE"));

  const personal = repositoryFixture(async () => json({ total_count: 1, repositories: [{ ...repositoryRow(),
    owner: { id: 9, login: "person", type: "User" } }] }));
  await assert.rejects(personal.inspectConnection(), errorCode("FORBIDDEN"));
  const provider = createRepositoryProvider("github", { ...options, credential: async () => appCredential,
    assertRepositoryScope: () => { throw new Error("scope denied"); },
    fetch: async url => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/access_tokens")) return json({ token: "ghs_fixture" }, 201);
      return json(repositoryRow());
    } });
  await assert.rejects(provider.getRepository("5"), /scope denied/);
});
