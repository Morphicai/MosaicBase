const webpack = require("webpack");
const { resolve } = require("node:path");

const root = resolve(__dirname, "..");
const compiler = webpack({ mode: "production", entry: resolve(root, "public/storefront/storefront.js"),
    output: { path: resolve(root, "dist"), filename: "storefront.js" } });
compiler.run((error, stats) => compiler.close(closeError => {
    if (error || closeError || stats.hasErrors()) {
        console.error(error || closeError || stats.toString({ errors: true, all: false }));
        process.exitCode = 1;
    }
}));
