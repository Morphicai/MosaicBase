import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { MANIFEST_PATH, MF_PATH, TARGETS, parseApplicationDeclaration, parseMfRelease } from "@mosaic-base/app-runtime/protocol";

const SLUG = /^[a-z][a-z0-9-]{0,49}$/;
const VERSION = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
const GENERATED = ".mosaic-generated";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const json = value => JSON.stringify(value, null, 2) + "\n";

async function within(root, path) {
  const file = await realpath(resolve(root, path));
  if (file !== root && !file.startsWith(root + sep)) throw new Error("SDK source must stay inside the application tree");
  return file;
}

async function index(directory, path = "") {
  const files = [];
  for (const item of await readdir(join(directory, path), { withFileTypes: true })) {
    const name = path + item.name;
    if (name === "mf-stats.json") {
      await rm(join(directory, name));
    } else if (item.isDirectory()) {
      files.push(...await index(directory, name + "/"));
    } else if (item.isFile()) {
      files.push([name, sha(await readFile(join(directory, name)))]);
    } else throw new Error("MF files must be regular files");
  }
  return files;
}

export async function buildApplication({ root, definition }) {
  root = await realpath(root);
  const { sdkPackages = [], ...app } = definition;
  const declaration = parseApplicationDeclaration({ ...app, manifestVersion: 2 });
  if (!Array.isArray(sdkPackages) || sdkPackages.length > 16) throw new Error("Invalid SDK package definitions");
  const publisherKey = declaration.appKey;

  const dist = join(root, "dist");
  await mkdir(dist, { recursive: true });
  if (await realpath(dist) !== dist) throw new Error("The dist directory must not be a symlink");
  const output = join(dist, "mosaic");
  // Webpack derives module IDs from paths relative to root; keep wrappers stable across rebuilds.
  const stage = join(dist, ".mosaic-build");
  await mkdir(stage);
  const scoped = join(stage, "output");
  const references = [];
  const packageNames = new Set(), capabilityNames = new Set();
  let keepPrevious = false;
  try {
    await mkdir(join(scoped, ".well-known"), { recursive: true });
    for (const pkg of sdkPackages) {
      if (typeof pkg.name !== "string" || !SLUG.test(pkg.name) || packageNames.has(pkg.name))
        throw new Error("An SDK package requires a unique name slug");
      packageNames.add(pkg.name);
      const producer = `app.${publisherKey}.${pkg.name}`;
      if (producer.length > 100) throw new Error("MF producer ID is too long");
      const meta = JSON.parse(await readFile(await within(root, join(pkg.packageDir ?? ".", "package.json")), "utf8"));
      const version = meta.version;
      if (typeof version !== "string" || version.length > 100 || !VERSION.test(version))
        throw new Error("SDK package.json must have a stable three-component version");
      const directory = join(scoped, MF_PATH.slice(1), pkg.name, version);
      const capabilities = [];
      const exposes = { browser: {}, node: {} };
      const exports = Object.entries(pkg.exports ?? {});
      if (!exports.length || exports.length > 64) throw new Error("Each SDK package needs one or more exports");
      for (const [name, item] of exports) {
        if (!SLUG.test(name) || capabilityNames.has(name)) throw new Error("Each exported capability needs a unique name slug");
        capabilityNames.add(name);
        if (!Array.isArray(item.targets) || !item.targets.length || new Set(item.targets).size !== item.targets.length ||
            item.targets.some(target => !TARGETS.includes(target))) throw new Error("SDK targets must be browser or node");
        const source = await within(root, item.source);
        if (!(await stat(source)).isFile()) throw new Error("An SDK export needs a source file");
        const wrapperDir = join(stage, "wrappers", pkg.name);
        await mkdir(wrapperDir, { recursive: true });
        const wrapper = join(wrapperDir, name + ".mjs");
        await writeFile(wrapper, `import factory from ${JSON.stringify(source)};\nexport const createSdk = context => factory(context);\n`, { flag: "wx" });
        const map = {};
        for (const target of item.targets) {
          const expose = "./" + name;
          map[target] = expose;
          exposes[target][expose] = wrapper;
        }
        capabilities.push({ id: `app.${publisherKey}.${name}`, major: item.major, description: item.description, usage: item.usage, exposes: map });
      }
      const inputs = TARGETS.filter(target => Object.keys(exposes[target]).length).map(target => ({
        target, directory: join(directory, target), exposes: exposes[target],
      }));
      const { buildSdkTargets } = await import("./federation.mjs");
      await buildSdkTargets(root, producer, inputs);
      const targets = {};
      for (const input of inputs) {
        const files = Object.fromEntries((await index(input.directory)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
        targets[input.target] = { files, manifest: "mf-manifest.json", digest: sha(JSON.stringify(files)) };
      }
      const reference = `${MF_PATH}${pkg.name}/${version}/mf-release.json`;
      const release = parseMfRelease({ releaseVersion: 1, producer, version, targets, capabilities }, reference);
      await writeFile(join(directory, "mf-release.json"), json(release), { flag: "wx" });
      references.push(reference);
    }
    if (references.length) declaration.mfReleases = references;
    parseApplicationDeclaration(declaration);
    await writeFile(join(scoped, MANIFEST_PATH.slice(1)), json(declaration), { flag: "wx" });
    await writeFile(join(scoped, GENERATED), "Generated by @mosaic-base/app-build.\n", { flag: "wx" });
    let hasPrevious = false;
    try {
      if (await realpath(output) !== output || await readFile(join(output, GENERATED), "utf8") !== "Generated by @mosaic-base/app-build.\n")
        throw new Error("Refusing to replace a directory not owned by the Mosaic build");
      await rename(output, join(stage, "previous"));
      hasPrevious = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (await stat(output).then(() => true, cause => { if (cause.code === "ENOENT") return false; throw cause; }))
        throw new Error("Refusing to replace a directory not owned by the Mosaic build");
    }
    try {
      await rename(scoped, output);
    } catch (error) {
      // Leave the previous build recoverable if an external writer moved the destination.
      if (hasPrevious) {
        keepPrevious = true;
        await rename(join(stage, "previous"), output);
        keepPrevious = false;
      }
      throw error;
    }
    return { directory: output, declaration };
  } finally {
    if (!keepPrevious) await rm(stage, { recursive: true, force: true });
  }
}
