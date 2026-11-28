import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import webpack from "webpack";
const require = createRequire(import.meta.url);
const { ModuleFederationPlugin } = require("@module-federation/enhanced/webpack");

export async function buildSdkTargets(root, producer, targets) {
  const configs = targets.map(({ target, directory, exposes }) => {
    const name = "ext_" + Buffer.from(producer).toString("hex") + "_" + target;
    return {
      name, context: root, mode: "production", devtool: false,
      target: target === "node" ? "async-node" : "web", entry: {},
      resolve: { extensions: [".ts", ".mjs", ".js", ".cjs", ".json"] },
      module: { rules: [{ test: /\.[cm]?ts$/, exclude: /node_modules/, use: fileURLToPath(new URL("./ts-loader.cjs", import.meta.url)) }] },
      optimization: { splitChunks: false },
      output: { path: directory, filename: "[name].[contenthash].js", publicPath: "auto", uniqueName: name },
      plugins: [new ModuleFederationPlugin({
        name, filename: "remoteEntry.js", manifest: true, dts: false, exposes,
        ...(target === "node" ? { library: { type: "commonjs-module", name }, runtimePlugins: [require.resolve("@module-federation/node/runtimePlugin")] } : {}),
      })],
    };
  });
  await new Promise((resolve, reject) => {
    const compiler = webpack(configs);
    compiler.run((error, stats) => compiler.close(closeError => {
      if (error || closeError || stats?.hasErrors()) reject(error || closeError || new Error(stats.toString({ all: false, errors: true })));
      else resolve();
    }));
  });
}
