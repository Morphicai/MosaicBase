import { deepEqual, equal, notEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { defineSdk } from "../index.js";
import { createDiscoveryHandler } from "../server.mjs";

const require = createRequire(import.meta.url);
const { createManager } = require("../../shell/dist/manager.js");

test("the same SDK method receives the current context in local use", async () => {
  const createSdk = defineSdk({ async list(ctx, suffix) { return ctx.http.get(ctx.options.scope + suffix); } });
  const ctx = { options: { scope: "notes" }, http: { get: path => Promise.resolve([path]) } };
  deepEqual(await createSdk(ctx).list("/mine"), ["notes/mine"]);
});

test("Shell initializes a custom asynchronous SDK once per scope and disposes each separately", async () => {
  const events = [];
  const createSdk = defineSdk(async ({ appId }) => {
    events.push("create-" + appId);
    await Promise.resolve();
    return { appId, dispose() { events.push("dispose-" + appId); } };
  });
  const scope = appId => createManager({
    bootstrap: { appId, target: "node", modules: { notes: { enabled: true, target: "node" } }, bindings: { notes: "notes" } },
    contextFor: () => ({ appId }), loadModule: () => Promise.resolve({ createSdk }), timeoutMs: 3000,
  });
  const one = scope("request-one"), two = scope("request-two");
  const [a, b, c] = await Promise.all([one.getSdk("notes"), one.getSdk("notes"), two.getSdk("notes")]);
  equal(a, b);
  notEqual(a, c);
  deepEqual(events, ["create-request-one", "create-request-two"]);
  await one.dispose();
  deepEqual(events, ["create-request-one", "create-request-two", "dispose-request-one"]);
  await two.dispose();
  equal(events.at(-1), "dispose-request-two");
});

test("discovery serves the exact manifest, runtime identity, and HEAD without traversing into other files", async () => {
  const path = new URL("../../../examples/application-declarations/notes/", import.meta.url);
  const identity = "a".repeat(64);
  const discover = createDiscoveryHandler({ root: fileURLToPath(path), deploymentIdentity: identity });
  const manifestPath = "/.well-known/mosaic-manifest";
  const result = await discover(manifestPath);
  deepEqual(result.body, readFileSync(new URL("." + manifestPath, path)));
  equal(result.headers["X-Mosaic-Deployment-Identity"], identity);
  equal((await discover(manifestPath, "HEAD")).body, undefined);
  equal((await discover(manifestPath, "POST")).status, 405);
  equal(await discover("/.well-known/mosaic-mf/sdk/1.0.0/node/../mf-release.json"), null);
  equal((await discover("/.well-known/mosaic-mf/sdk/1.0.0/node/missing.js")).status, 404);
  equal(await discover("/package.json"), null);
});
