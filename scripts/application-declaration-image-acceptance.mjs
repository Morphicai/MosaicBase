import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const kitInput = process.argv[2];
if (!kitInput) throw new Error("Usage: node scripts/application-declaration-image-acceptance.mjs <built-kit> [local-base-image]");
const kit = resolve(kitInput);
const tools = ["app-runtime", "app-build"];
const manifest = JSON.parse(readFileSync(join(kit, "manifest.json")));
if (!manifest.buildPerformed) throw new Error("Build the Developer Kit before container acceptance");
const nodeImage = process.argv[3] || manifest.toolchain.containerNodeImage;
if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]+$/.test(nodeImage)) throw new Error("Invalid base image");
const pnpm = manifest.toolchain.pnpm;
if (!/^\d+\.\d+\.\d+$/.test(pnpm)) throw new Error("Invalid pnpm version");
const root = mkdtempSync(join(tmpdir(), "mosaic-discovery-image-"));
const name = "mosaic-declaration-check-" + randomBytes(5).toString("hex"), image = name + ":local";
const docker = (args, options = {}) => execFileSync("docker", args, { encoding: "utf8", timeout: 300_000, ...options });
let built = false;
try {
  const dependencies = Object.fromEntries(tools.map(tool => {
    const id = "@mosaic-base/" + tool;
    const artifact = manifest.packages.find(pkg => pkg.name === id);
    const path = basename(artifact.tarball);
    mkdirSync(join(root, "vendor"), { recursive: true });
    cpSync(join(kit, artifact.tarball), join(root, "vendor", path));
    return [id, "file:./vendor/" + path];
  }));
  writeFileSync(join(root, "package.json"), JSON.stringify({
    name: "container-discovery-fixture", type: "module", version: "1.0.0", private: true,
    dependencies: { "@mosaic-base/app-runtime": dependencies["@mosaic-base/app-runtime"] },
    devDependencies: { "@mosaic-base/app-build": dependencies["@mosaic-base/app-build"] },
    pnpm: { overrides: { ...manifest.buildOverrides, "@mosaic-base/app-build>@mosaic-base/app-runtime": dependencies["@mosaic-base/app-runtime"] } },
    scripts: { build: "node build.mjs" },
  }));
  writeFileSync(join(root, "build.mjs"), `
    import { defineApp } from "@mosaic-base/app-runtime";
    import { buildApplication } from "@mosaic-base/app-build";
    await buildApplication({ root: import.meta.dirname, definition: defineApp({
      name: "Container discovery fixture", entries: [{ id: "home", type: "page", pathPattern: "/fixture/*" }],
      appKey: "fixture",
      sdkPackages: [{ name: "sdk", exports: {
        read: { source: "./read.mjs", targets: ["browser", "node"], major: 1, description: "Read fixture", usage: "Call read()" }
      }}]
    }) });
  `);
  writeFileSync(join(root, "read.mjs"), 'import { defineSdk } from "@mosaic-base/app-runtime";\nexport default defineSdk({ read() { return 42; } });');
  writeFileSync(join(root, "server.mjs"), `
    import { createServer } from "node:http";
    import { createDiscoveryHandler } from "@mosaic-base/app-runtime/server";
    const handler = createDiscoveryHandler({ root: new URL("./dist/mosaic", import.meta.url).pathname });
    createServer(async (req, res) => {
      try {
        const hit = await handler(req.url, req.method);
        if (!hit) return res.writeHead(404).end();
        res.writeHead(hit.status, hit.headers).end(hit.body);
      } catch { res.writeHead(500).end(); }
    }).listen(8099, "127.0.0.1");
  `);
  writeFileSync(join(root, "Dockerfile"), `
FROM ${nodeImage} AS build
USER root
WORKDIR /fixture
RUN npm install --prefix /fixture-tools pnpm@${pnpm}
COPY . .
RUN /fixture-tools/node_modules/.bin/pnpm install --prod=false --registry https://registry.npmjs.org/ --ignore-scripts && /fixture-tools/node_modules/.bin/pnpm build && CI=true /fixture-tools/node_modules/.bin/pnpm install --prod --frozen-lockfile --offline --ignore-scripts
FROM ${nodeImage}
USER root
WORKDIR /fixture
COPY --from=build --chown=node:node /fixture/dist ./dist
COPY --from=build --chown=node:node /fixture/node_modules ./node_modules
COPY --chown=node:node server.mjs .
USER node
ENTRYPOINT ["node", "server.mjs"]
`);
  docker(["build", "--progress=plain", "--tag", image, root], { stdio: "inherit" });
  built = true;
  docker(["run", "--detach", "--rm", "--name", name, image]);
  docker(["exec", name, "node", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { existsSync } from "node:fs";
    import { parseApplicationDeclaration, parseMfRelease, verifyReleaseFiles } from "@mosaic-base/app-runtime/protocol";
    const base = "http://127.0.0.1:8099";
    let response;
    for (let attempt = 0; attempt < 20; attempt++) {
      response = await fetch(base + "/.well-known/mosaic-manifest").catch(() => null);
      if (response?.ok) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert(response?.ok);
    const app = parseApplicationDeclaration(await response.json());
    assert.equal(app.name, "Container discovery fixture");
    const [path] = app.mfReleases;
    const sdk = parseMfRelease(await fetch(base + path).then(result => result.json()), path);
    for (const [target, index] of Object.entries(sdk.targets)) {
      const files = new Map();
      for (const file of Object.keys(index.files)) {
        const result = await fetch(base + path.replace("mf-release.json", target + "/" + file));
        assert(result.ok);
        files.set(file, Buffer.from(await result.arrayBuffer()));
      }
      verifyReleaseFiles(index, files);
    }
    assert.notEqual(process.getuid(), 0);
    assert(!existsSync("build.mjs") && !existsSync("read.mjs") && !existsSync("node_modules/@mosaic-base/app-build"));
    console.log("PASS production container serves generated application and MF files using only runtime dependencies");
  `], { stdio: "inherit" });
} finally {
  if (built) {
    try { docker(["stop", "--time", "1", name], { stdio: "ignore" }); } catch { /* no fixture process */ }
    try { docker(["image", "rm", image], { stdio: "ignore" }); } catch { /* fixture image was not created */ }
  }
  rmSync(root, { recursive: true, force: true });
}
