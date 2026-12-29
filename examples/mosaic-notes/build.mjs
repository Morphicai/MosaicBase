import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { buildApplication } from "@mosaic-base/app-build";
import definition from "./app.mosaic.mjs";
const require = createRequire(import.meta.url);
const shellRoot = dirname(require.resolve("@mosaic-base/shell/package.json"));
const webpack = createRequire(resolve(shellRoot, "package.json"))("webpack");
await new Promise((resolve, reject) => {
    const compiler = webpack({ context: import.meta.dirname, mode: "production", devtool: false,
        entry: "./browser.mjs", output: { path: new URL("./dist/app", import.meta.url).pathname, filename: "notes.js", publicPath: "auto", clean: true },
    });
    compiler.run((error, stats) => compiler.close(closeError => {
        if (error || closeError || stats.hasErrors()) reject(error || closeError || new Error(stats.toString({ all: false, errors: true })));
        else resolve();
    }));
});
const workspace = resolve(import.meta.dirname, "dist/admin-workspace");
await mkdir(resolve(workspace, "assets"), { recursive: true });
async function buildWorkspaceAsset(source, extension) {
    const bytes = await readFile(resolve(import.meta.dirname, source));
    const digest = createHash("sha256").update(bytes).digest("hex");
    const path = `assets/notes-${digest}.${extension}`;
    await writeFile(resolve(workspace, path), bytes);
    return path;
}
const [clientEntry, style] = await Promise.all([
    buildWorkspaceAsset("admin-editor.mjs", "js"), buildWorkspaceAsset("admin-workspace.css", "css"),
]);
const renderSources = await Promise.all(["admin-workspace.mjs", "views.mjs"].map(file => readFile(resolve(import.meta.dirname, file))));
const version = createHash("sha256").update(clientEntry + style);
for (const source of renderSources) version.update(source);
await writeFile(resolve(workspace, "manifest.json"), JSON.stringify({
    protocolMajor: 1, appId: definition.appKey,
    appVersion: version.digest("hex"),
    serverEntry: "server.mjs", clientEntry, styles: [style], assets: [clientEntry, style],
}));
await buildApplication({ root: import.meta.dirname, definition });
console.log("Built Notes browser application and browser/Node MF SDK");
