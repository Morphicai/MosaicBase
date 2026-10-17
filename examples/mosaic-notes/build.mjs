import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const shellRoot = dirname(require.resolve("@mosaic-base/shell/package.json"));
const { buildFederation } = await import(pathToFileURL(resolve(shellRoot, "scripts/build-mf.mjs")));
const webpack = createRequire(resolve(shellRoot, "package.json"))("webpack");
await buildFederation({ root: import.meta.dirname, name: "mosaic_notes", exposes: { "./sdk": "./sdk.mjs" } });
await new Promise((resolve, reject) => {
    const compiler = webpack({ context: import.meta.dirname, mode: "production", devtool: false,
        entry: "./browser.mjs", output: { path: new URL("./dist/app", import.meta.url).pathname, filename: "notes.js", publicPath: "auto", clean: true },
    });
    compiler.run((error, stats) => compiler.close(closeError => {
        if (error || closeError || stats.hasErrors()) reject(error || closeError || new Error(stats.toString({ all: false, errors: true })));
        else resolve();
    }));
});
console.log("Built Notes browser application and browser/Node MF SDK");
