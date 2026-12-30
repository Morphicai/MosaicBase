import webpack from 'webpack';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { ModuleFederationPlugin } = require('@module-federation/enhanced/webpack');

/** Small shared build function; producers remain independent from consumer applications. */
export async function buildFederation({ root, name, exposes, targets = ['browser', 'node'], output = 'dist/mf' }) {
  const configs = targets.map(target => ({
    name: `${name}/${target}`, context: root, mode: 'production', devtool: false,
    target: target === 'node' ? 'async-node' : 'web', entry: {},
    optimization: { splitChunks: false },
    output: { path: resolve(root, output, target), filename: '[name].[contenthash].js', publicPath: 'auto', uniqueName: `${name}_${target}`, clean: true },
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
/** Build the official legacy and Mosaic releases side-by-side from the shared catalog. */
export async function buildOfficialFederation({ root, role, exposes }) {
  const {
    OFFICIAL_MF_CATALOG,
    OFFICIAL_MF_GENERATIONS,
    officialMfContainer,
    officialMfTargets,
  } = require('@mosaic-base/common/dist/utils/official-mf-catalog');
  if (!Object.hasOwn(OFFICIAL_MF_CATALOG, role)) throw new Error('Unknown official MF role ' + role);
  const { abilities } = OFFICIAL_MF_CATALOG[role];
  const targets = officialMfTargets(role);
  const legacyNavigationMajor = role === 'shell' ? Number(process.env.MOSAIC_NAVIGATION_CONTRACT_MAJOR ?? 1) : undefined;
  if (legacyNavigationMajor !== undefined && legacyNavigationMajor !== 1 && legacyNavigationMajor !== 2)
    throw new Error('Unsupported navigation contract');

  function modulesFor(target) {
    const modules = typeof exposes === 'function' ? exposes(target) : exposes;
    const expected = abilities.filter(ability => ability.targets.includes(target)).map(ability => ability.expose);
    return Object.fromEntries(expected.map(expose => {
      if (!Object.hasOwn(modules, expose)) throw new Error('Missing official MF expose ' + role + ' ' + target + ' ' + expose);
      return [expose, modules[expose]];
    }));
  }

  for (const generation of OFFICIAL_MF_GENERATIONS) {
    const output = generation === 'legacy' ? 'dist/mf' : 'dist/mf/mosaic';
    const name = officialMfContainer(generation, role);
    await buildFederation({ root, name, exposes: modulesFor, targets, output });
    for (const target of targets) {
      const directory = resolve(root, output, target);
      const manifest = JSON.parse(await readFile(resolve(directory, 'mf-manifest.json'), 'utf8'));
      const container = name + '_' + target;
      const actual = manifest.exposes.map(entry => entry.path).sort();
      const expected = Object.keys(modulesFor(target)).sort();
      if (manifest.name !== container || manifest.metaData.globalName !== container ||
        JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error('Official MF build does not match the catalog for ' + container);
      if (role === 'shell' && (generation === 'mosaic' || legacyNavigationMajor === 2)) {
        await writeFile(resolve(directory, 'mosaic-navigation-contract.json'), '{"major":2}');
      }
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  await buildOfficialFederation({ root, role: 'shell', exposes: {
    './runtime': './dist/runtime.js',
    './http': './dist/providers/http.js',
    './navigation': './dist/providers/navigation.js',
    './storage': './dist/providers/storage.js',
    './locale': './dist/providers/locale.js',
  } });
  console.log('Built both official Shell browser/Node releases');
}
