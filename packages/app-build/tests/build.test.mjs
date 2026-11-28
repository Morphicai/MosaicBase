import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseApplicationDeclaration, parseMfRelease, verifyReleaseFiles } from "@mosaic-base/app-runtime/protocol";
import { createDiscoveryHandler } from "@mosaic-base/app-runtime/server";
import { buildApplication } from "../index.mjs";

const readJson = async path => JSON.parse(await readFile(path, "utf8"));
const simple = { appKey: "notes", name: "Notes", entries: [{ id: "notes", type: "page", pathPattern: "/notes/*" }] };

test("a site can build and serve its declaration without MF output", async t => {
  const root = await mkdtemp(join(tmpdir(), "mosaic-app-build-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = join(root, "dist/mosaic");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "manual.txt"), "preserve this");
  await assert.rejects(buildApplication({ root, definition: simple }), /Refusing to replace/);
  assert.equal(await readFile(join(output, "manual.txt"), "utf8"), "preserve this");
  await rm(output, { recursive: true });
  const { directory } = await buildApplication({ root, definition: simple });
  const response = await createDiscoveryHandler({ root: directory })("/.well-known/mosaic-manifest");
  assert.deepEqual(parseApplicationDeclaration(JSON.parse(response.body)), { ...simple, manifestVersion: 2 });
  await assert.rejects(readFile(join(directory, ".well-known/mosaic-mf")), { code: "ENOENT" });
});

test("one source declaration builds two Enhanced MF capabilities and verified private artifacts", { timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "mosaic-multi-sdk-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "notes", version: "1.2.3", type: "module" }));
  // A source import of the public runtime proves Browser packaging stays clear of node:fs/crypto.
  const runtime = new URL("../../app-runtime/index.js", import.meta.url).pathname;
  await writeFile(join(root, "personal.ts"), `import { defineSdk } from ${JSON.stringify(runtime)};
      export default defineSdk({ list({ appId }: { appId: string }) { return [appId]; } });`);
  await writeFile(join(root, "published.mjs"), `export default async () => ({ list() { return ["public"]; } });`);
  const { directory, declaration } = await buildApplication({
    root, definition: {
      ...simple, sdkPackages: [{ name: "sdk", exports: {
        personal: { source: "./personal.ts", major: 1, targets: ["browser", "node"], description: "Private notes", usage: "Use list()" },
        published: { source: "./published.mjs", major: 1, targets: ["browser"], description: "Public notes", usage: "Use list()" },
      } }],
    },
  });
  assert.equal(declaration.mfReleases.length, 1);
  const [reference] = declaration.mfReleases;
  const release = parseMfRelease(await readJson(join(directory, reference)), reference);
  const handler = createDiscoveryHandler({ root: directory });
  for (const [target, index] of Object.entries(release.targets)) {
    const prefix = reference.replace("mf-release.json", target + "/");
    const files = new Map();
    for (const file of Object.keys(index.files)) files.set(file, (await handler(prefix + file)).body);
    verifyReleaseFiles(index, files);
    const mf = JSON.parse(files.get(index.manifest));
    const paths = mf.exposes.map(expose => expose.path).sort();
    assert.deepEqual(paths, target === "browser" ? ["./personal", "./published"] : ["./personal"]);
  }
});
