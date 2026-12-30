import webpack from 'webpack';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { ModuleFederationPlugin } = require('@module-federation/enhanced/webpack');

/** Small shared build function; producers remain independent from consumer applications. */
export async function buildFederation({ root, name, exposes, targets = ['browser', 'node'] }) {
  const configs = targets.map(target => ({
    name: `${name}/${target}`, context: root, mode: 'production', devtool: false,
    target: target === 'node' ? 'async-node' : 'web', entry: {},
    optimization: { splitChunks: false },
    output: { path: resolve(root, 'dist/mf', target), filename: '[name].[contenthash].js', publicPath: 'auto', uniqueName: `${name}_${target}`, clean: true },
    plugins: [new ModuleFederationPlugin({
      name: `${name}_${target}`, filename: 'remoteEntry.js', manifest: true, dts: false,
      ...(target === 'node' ? { library: { type: 'commonjs-module', name: `${name}_${target}` }, runtimePlugins: [require.resolve('@module-federation/node/runtimePlugin')] } : {}),
      exposes: typeof exposes === 'function' ? exposes(target) : exposes,
    })],
  }));
  await new Promise((resolve, reject) => {
    const compiler = webpack(configs);
    compiler.run((error, stats) => compiler.close(closeError => {
      if (error || closeError || stats.hasErrors()) reject(error || closeError || new Error(stats.toString({ all: false, errors: true })));
      else resolve();
    }));
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const navigationMajor = Number(process.env.MOSAIC_NAVIGATION_CONTRACT_MAJOR ?? 1);
  if (navigationMajor !== 1 && navigationMajor !== 2) throw new Error('Unsupported navigation contract');
  await buildFederation({ root, name: 'mosaic_shell', exposes: { './runtime': './dist/runtime.js', './http': './dist/providers/http.js', './navigation': './dist/providers/navigation.js', './storage': './dist/providers/storage.js', './locale': './dist/providers/locale.js' } });
  if (navigationMajor === 2) {
    await Promise.all(['browser', 'node'].map(target => writeFile(
      resolve(root, 'dist/mf', target, 'mosaic-navigation-contract.json'), JSON.stringify({ major: navigationMajor }),
    )));
  }
  console.log('Built Mosaic Shell browser/Node MF');
}
