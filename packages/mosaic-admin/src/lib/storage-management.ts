import { matches } from "@mosaic-base/permission";
import { core, CoreError } from "./core";
import { storageProviders, storagePurposes, type StorageOperationPage, type StorageSnapshot } from "./storage-contract";

const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}";
const routes: [string, string][] = [
  ["GET", "storage/configuration"],
  ["GET", "storage/operations"],
  ["POST", "storage/connections"],
  ["POST", `storage/connections/${uuid}/revisions`],
  ["POST", `storage/connections/${uuid}/revisions/${uuid}/test`],
  ["POST", "storage/configuration/commit"],
  ["DELETE", `storage/connections/${uuid}`],
  ["POST", `storage/operations/${uuid}/retry`],
];
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CoreError("validation", 400);
  return value as Record<string, unknown>;
}
function pick(value: unknown, fields: readonly string[]) {
  const source = record(value);
  return Object.fromEntries(fields.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}
function credentialFields(body: Record<string, unknown>) {
  return {
    ...(body.credentials === undefined ? {} : { credentials: pick(body.credentials, ["accessKeyId", "secretAccessKey", "sessionToken"]) }),
    ...(body.runtimeOptions === undefined ? {} : { runtimeOptions: pick(body.runtimeOptions, ["forcePathStyle"]) }),
  };
}
/** Public administration projection. Secret refs, ciphertext and fingerprints never enter client props. */
export function storageSnapshot(value: StorageSnapshot): StorageSnapshot {
  if (!value || !Array.isArray(value.connections) || !Number.isInteger(value.configRevision) || !Array.isArray(value.localRootIds))
    throw new CoreError("unavailable");
  return {
    configRevision: value.configRevision,
    defaultStorageId: value.defaultStorageId,
    status: value.status,
    rules: pick(value.rules, storagePurposes),
    localRootIds: value.localRootIds.filter((item) => typeof item === "string"),
    connections: value.connections.map((connection) => {
      if (!storageProviders.includes(connection.provider) || !Array.isArray(connection.revisions)) throw new CoreError("unavailable");
      return {
        storageId: connection.storageId,
        key: connection.key,
        name: connection.name,
        provider: connection.provider,
        state: connection.state,
        locator: pick(connection.locator, [
          "rootId",
          "endpoint",
          "region",
          "bucket",
          "thumbnailBucket",
          "prefix",
        ]) as StorageSnapshot["connections"][number]["locator"],
        activeRevisionId: connection.activeRevisionId,
        rowRevision: connection.rowRevision,
        health: connection.health,
        healthCheckedAt: connection.healthCheckedAt === null ? null : Number(connection.healthCheckedAt),
        affectedFiles: connection.affectedFiles,
        pendingOperations: connection.pendingOperations,
        retainedUploads: connection.retainedUploads,
        revisions: connection.revisions.map((revision) => ({
          revisionId: revision.revisionId,
          validation: revision.validation,
          validatedAt: revision.validatedAt === null ? null : Number(revision.validatedAt),
          credentialsConfigured: revision.credentialsConfigured,
          runtimeOptions: pick(revision.runtimeOptions || {}, ["forcePathStyle"]),
        })),
      };
    }),
  };
}
export async function storageWorkspace(token: string) {
  const [snapshot, operations] = await Promise.all([
    core<StorageSnapshot>("system/storage/configuration", token),
    core<StorageOperationPage>("system/storage/operations?status=unfinished", token),
  ]);
  return { snapshot: storageSnapshot(snapshot), operations };
}
export async function storageManagement(request: Request, route: string, user: { perms: string[] }, token: string, origin: string) {
  if (!routes.some(([method, pattern]) => request.method === method && new RegExp(`^${pattern}$`).test(route)))
    throw new CoreError("notFound", 404);
  const read = request.method === "GET";
  if (!user.perms.some((held) => matches(held, read ? "platform:storage:read" : "platform:storage:write")))
    throw new CoreError("forbidden", 403);
  if (!read && request.headers.get("origin") !== origin) throw new CoreError("forbidden", 403);
  let body: Record<string, unknown> | undefined;
  if (!read) {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > 65536 || (raw && !request.headers.get("content-type")?.includes("application/json")))
      throw new CoreError("validation", 400);
    let input: Record<string, unknown>;
    try {
      input = raw ? record(JSON.parse(raw)) : {};
    } catch {
      throw new CoreError("validation", 400);
    }
    if (route === "storage/connections")
      body = {
        ...pick(input, ["key", "name", "provider", "expectedConfigRevision"]),
        locator: pick(input.locator, ["rootId", "endpoint", "region", "bucket", "thumbnailBucket", "prefix"]),
        ...credentialFields(input),
      };
    else if (route === "storage/configuration/commit") {
      if (!Array.isArray(input.changes) || input.changes.length > 100) throw new CoreError("validation", 400);
      body = {
        ...pick(input, ["expectedConfigRevision", "defaultStorageId"]),
        rules: pick(input.rules, storagePurposes),
        changes: input.changes.map((change) =>
          pick(change, ["storageId", "expectedRowRevision", "state", "revisionId", "name", "confirmAffectedFiles"]),
        ),
      };
    } else if (route.endsWith("/revisions")) body = { ...pick(input, ["expectedRowRevision"]), ...credentialFields(input) };
    else if (request.method === "DELETE") body = pick(input, ["expectedConfigRevision"]);
    else body = {};
  }
  let path = "system/" + route;
  if (route === "storage/operations") {
    const query = new URLSearchParams(),
      input = new URL(request.url).searchParams;
    for (const key of ["storageId", "status", "page", "pageSize"]) {
      const value = input.get(key);
      if (value) query.set(key, value.slice(0, 100));
    }
    if (query.size) path += "?" + query;
  }
  const result = await core(path, token, request.method, body, route.endsWith("/test") ? 90000 : 15000);
  let output: unknown;
  if (route === "storage/configuration" || route === "storage/configuration/commit") output = storageSnapshot(result as StorageSnapshot);
  else if (route === "storage/operations") {
    const page = result as StorageOperationPage;
    if (!page || !Array.isArray(page.items)) throw new CoreError("unavailable");
    output = {
      ...pick(page, ["total", "page", "pageSize", "totalPages"]),
      items: page.items.map((item) =>
        pick(item, [
          "operationId",
          "kind",
          "storageId",
          "revisionId",
          "fileId",
          "status",
          "leased",
          "paused",
          "attempts",
          "nextAttemptAt",
          "errorCode",
          "objectCount",
          "createdAt",
          "completedAt",
        ]),
      ),
    };
  } else if (request.method === "DELETE") output = { ok: true };
  else
    output = pick(
      result,
      route.endsWith("/test")
        ? ["operationId", "passed", "cleanupPending"]
        : route.endsWith("/retry")
        ? ["complete"]
        : ["storageId", "revisionId"],
    );
  return Response.json(output, { headers: { "Cache-Control": "no-store" } });
}
