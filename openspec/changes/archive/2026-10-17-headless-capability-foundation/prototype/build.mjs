import webpack from 'webpack';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { definitions, remoteName } from './module-definitions.mjs';

const require = createRequire(import.meta.url);
const { ModuleFederationPlugin } = require('@module-federation/enhanced/webpack');
const root = dirname(fileURLToPath(import.meta.url));
const configs = [];
for (const target of ['browser', 'node']) {
  for (const [key, definition] of Object.entries(definitions)) {
    const name = remoteName(key, target);
    configs.push({
      name: `${target}/${key}`, context: root, mode: 'development', devtool: false,
      target: target === 'node' ? 'async-node' : 'web', entry: {},
      output: { path: resolve(root, 'dist', target, key), filename: '[name].js', publicPath: 'auto', uniqueName: name, clean: true },
      plugins: [new ModuleFederationPlugin({
        name, filename: 'remoteEntry.js', manifest: true, dts: false,
        ...(target === 'node' ? {
          library: { type: 'commonjs-module', name },
          runtimePlugins: [require.resolve('@module-federation/node/runtimePlugin')],
        } : {}),
        exposes: { [definition.expose]: `./modules/${definition.source}.mjs` },
      })],
    });
  }
}
configs.push({
  name: 'browser-bootstrap', context: root, mode: 'development', devtool: false,
  target: 'web', entry: { app: './web/app.mjs', 'react-app': './web/react-app.mjs' },
  output: { path: resolve(root, 'dist', 'web'), filename: '[name].js', clean: true },
});
const compiler = webpack(configs);
compiler.run((error, stats) => {
  compiler.close(() => {});
  if (error || stats.hasErrors()) {
    console.error(error || stats.toString({ all: false, errors: true }));
    process.exitCode = 1;
  } else console.log(`Built ${Object.keys(definitions).length} real MF providers for browser + Node, and the browser bootstrap.`);
});
