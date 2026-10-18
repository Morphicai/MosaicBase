import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { storageManagement } from "../src/lib/storage-management";
import { CoreError } from "../src/lib/core";

let server: ReturnType<typeof createServer>,
  received: { route: string; method: string; body: Record<string, unknown> }[] = [];
const previous = process.env.MOSAIC_API_URL,
  origin = "http://admin.test",
  id = "25292ddc-0737-45ed-9972-58c7c3c1885b",
  revision = "3477a5bb-9e6b-418e-9788-a30238117bf4";
before(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    received.push({ route: req.url!, method: req.method!, body });
    let data: unknown = { storageId: id, revisionId: revision, credentials: { secretAccessKey: "synthetic-should-not-be-returned" } };
    if (req.url === "/api/system/storage/configuration")
      data = {
        configRevision: 2,
        defaultStorageId: id,
        rules: {},
        status: "ready",
        localRootIds: ["default"],
        credentials: "synthetic-should-not-be-returned",
        connections: [
          {
            storageId: id,
            key: "default",
            name: "Default",
            provider: "local",
            state: "enabled",
            locator: { rootId: "default", prefix: "", rootIdentity: "internal-only" },
            activeRevisionId: revision,
            rowRevision: 1,
            affectedFiles: 0,
            pendingOperations: 0,
            retainedUploads: 0,
            health: "healthy",
            healthCheckedAt: 1,
            revisions: [
              {
                revisionId: revision,
                validation: "passed",
                runtimeOptions: {},
                validatedAt: 1,
                credentialsConfigured: false,
                credentialRef: "internal-only",
                ciphertext: "synthetic-should-not-be-returned",
              },
            ],
          },
        ],
      };
    if (req.url === "/api/system/storage/configuration/commit") {
      res.writeHead(409, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: 409, msg: "STORAGE_CONFIG_CONFLICT", data: { code: "STORAGE_CONFIG_CONFLICT" } }));
      return;
    }
    if (req.url?.endsWith("/retry")) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: 503, msg: "STORAGE_OPERATION_PAUSED", data: { code: "STORAGE_OPERATION_PAUSED", operationId: id } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: 200, data }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.MOSAIC_API_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
});
after(async () => {
  if (previous === undefined) delete process.env.MOSAIC_API_URL;
  else process.env.MOSAIC_API_URL = previous;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
const request = (route: string, method = "GET", body?: unknown, source = origin) =>
  new Request(origin + "/api/" + route, {
    method,
    ...(method === "GET" ? {} : { headers: { Origin: source, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }),
  });
test("storage configuration requires its independent permission and rejects unknown paths/origins before forwarding", async () => {
  const count = received.length;
  await assert.rejects(
    storageManagement(
      request("storage/configuration"),
      "storage/configuration",
      { perms: ["platform:file:read", "platform:file:write"] },
      "synthetic",
      origin,
    ),
    { status: 403 },
  );
  await assert.rejects(
    storageManagement(
      request("storage/connections", "POST"),
      "storage/connections",
      { perms: ["platform:storage:read"] },
      "synthetic",
      origin,
    ),
    { status: 403 },
  );
  await assert.rejects(
    storageManagement(
      request("storage/connections", "POST", {}, "http://wrong.test"),
      "storage/connections",
      { perms: ["platform:storage:write"] },
      "synthetic",
      origin,
    ),
    { status: 403 },
  );
  await assert.rejects(storageManagement(request("storage/environment"), "storage/environment", { perms: ["*"] }, "synthetic", origin), {
    status: 404,
  });
  assert.equal(received.length, count);
});
test("read metadata excludes roots' internal identity and every secret/ref/fingerprint field", async () => {
  const response = await storageManagement(
    request("storage/configuration"),
    "storage/configuration",
    { perms: ["platform:storage:read"] },
    "synthetic",
    origin,
  );
  const serialized = JSON.stringify(await response.json());
  assert.match(response.headers.get("cache-control")!, /no-store/);
  for (const forbidden of ["synthetic-should-not-be-returned", "rootIdentity", "credentialRef", "ciphertext"])
    assert(!serialized.includes(forbidden));
});
test("write-only credentials and locator/runtime fields are forwarded through explicit nested whitelists", async () => {
  const body = {
    key: "r2",
    name: "R2",
    provider: "r2",
    expectedConfigRevision: 2,
    locator: {
      endpoint: "https://storage.example",
      region: "auto",
      bucket: "media",
      prefix: "",
      rootIdentity: "forged",
      absolutePath: "/etc",
    },
    credentials: { accessKeyId: "synthetic-access", secretAccessKey: "synthetic-secret", injected: "removed" },
    runtimeOptions: { forcePathStyle: true, remoteScript: "removed" },
    userId: "forged",
  };
  const response = await storageManagement(
    request("storage/connections", "POST", body),
    "storage/connections",
    { perms: ["platform:storage:write"] },
    "synthetic",
    origin,
  );
  assert.deepEqual(await response.json(), { storageId: id, revisionId: revision });
  assert.deepEqual(received.at(-1)?.body, {
    key: "r2",
    name: "R2",
    provider: "r2",
    expectedConfigRevision: 2,
    locator: { endpoint: "https://storage.example", region: "auto", bucket: "media", prefix: "" },
    credentials: { accessKeyId: "synthetic-access", secretAccessKey: "synthetic-secret" },
    runtimeOptions: { forcePathStyle: true },
  });
});
test("conflicts and paused recovery preserve actionable safe codes and operation identity", async () => {
  const route = "storage/configuration/commit";
  await assert.rejects(
    storageManagement(
      request(route, "POST", { expectedConfigRevision: 1, defaultStorageId: null, rules: {}, changes: [] }),
      route,
      { perms: ["platform:storage:write"] },
      "synthetic",
      origin,
    ),
    (error: unknown) => error instanceof CoreError && error.status === 409 && error.failureCode === "STORAGE_CONFIG_CONFLICT",
  );
  const retry = `storage/operations/${id}/retry`;
  await assert.rejects(
    storageManagement(request(retry, "POST"), retry, { perms: ["platform:storage:write"] }, "synthetic", origin),
    (error: unknown) =>
      error instanceof CoreError && error.status === 503 && error.failureCode === "STORAGE_OPERATION_PAUSED" && error.operationId === id,
  );
});
