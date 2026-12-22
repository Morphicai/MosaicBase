import { buildApplication } from "@mosaic-base/app-build";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import definition from "./app.mosaic.mjs";

const root = import.meta.dirname;
const first = await buildApplication({ root, definition });
if (process.env.COMMERCE_MOCK_ACCEPTANCE_RELEASE === "true") {
    const staging = await mkdtemp(join(root, "dist", "acceptance-"));
    const original = join(staging, "original");
    try {
        await cp(first.directory, original, { recursive: true });
        await writeFile(join(staging, "package.json"), JSON.stringify({ version: "1.0.1" }));
        const second = await buildApplication({ root, definition: { ...definition, sdkPackages: definition.sdkPackages.map(pkg => ({
            ...pkg, packageDir: staging.slice(root.length + 1),
        })) } });
        const manifestPath = join(second.directory, ".well-known/mosaic-manifest");
        const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
        await cp(join(original, ".well-known/mosaic-mf"), join(second.directory, ".well-known/mosaic-mf"), { recursive: true });
        await writeFile(manifestPath, JSON.stringify({ ...manifest, mfReleases: [...first.declaration.mfReleases, ...manifest.mfReleases] }));
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
}
