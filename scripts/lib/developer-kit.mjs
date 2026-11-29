import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { applicationSourceFiles, kitInstallConfiguration } from './app-generator.mjs';

export const kitRootPackages = ['@mosaic-base/shell', '@mosaic-base/auth-sdk', '@mosaic-base/auth-ui', '@mosaic-base/client-sdk', '@mosaic-base/server-sdk', '@mosaic-base/admin-embed', '@mosaic-base/app-runtime', '@mosaic-base/app-build', '@mosaic-base/site-kit'];
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const digest = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest(algorithm === 'sha512' ? 'base64' : 'hex');
const edges = pkg => ({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies });
const blocked = /(?:^|\/)(?:node_modules|data|media|logs|artifacts|test|tests|__tests__|coverage|\.env[^/]*)(?:\/|$)|(?:\.sqlite(?:-[a-z]+)?|\.db|\.map|\.tsbuildinfo|\.(?:spec|test)\.[^.]+)$/;
const legal = /^(?:licen[sc]es?|copying|notices?|copyright|authors|third[-_]party)(?:$|[._-])/i;

export function planDeveloperKit(repository = root) {
  const packages = new Map();
  for (const group of ['packages', 'examples']) for (const item of readdirSync(join(repository, group), { withFileTypes: true })) {
    const directory = join(repository, group, item.name), path = join(directory, 'package.json');
    if (item.isDirectory() && existsSync(path)) { const pkg = json(path); packages.set(pkg.name, { directory, pkg }); }
  }
  const ordered = [], visited = new Set(), active = new Set();
  function visit(name) {
    if (visited.has(name)) return;
    if (active.has(name)) throw new Error('Circular developer-kit dependency: ' + name);
    const row = packages.get(name); if (!row) throw new Error('Unknown developer-kit package: ' + name);
    active.add(name);
    for (const [dependency, version] of Object.entries(edges(row.pkg))) {
      if (packages.has(dependency)) visit(dependency);
      else if (String(version).startsWith('workspace:')) throw new Error('Missing internal package: ' + dependency);
    }
    active.delete(name); visited.add(name); ordered.push(row);
  }
  kitRootPackages.forEach(visit);
  return ordered;
}

function copyPublished(source, destination, repository, prefix = '') {
  if (blocked.test(prefix)) return;
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error('Publishable content must not contain symlinks: ' + prefix);
  if (stat.isDirectory()) {
    mkdirSync(destination, { recursive: true });
    for (const entry of readdirSync(source)) copyPublished(join(source, entry), join(destination, entry), repository, prefix ? prefix + '/' + entry : entry);
    return;
  }
  const bytes = readFileSync(source);
  if (bytes.includes(Buffer.from(realpathSync(repository))) || bytes.includes(Buffer.from('SYNTHETIC_SECRET_MUST_NOT_SHIP'))) throw new Error('Private path or sentinel in publishable file: ' + prefix);
  mkdirSync(dirname(destination), { recursive: true }); cpSync(source, destination);
}

function assertInternalImports(directory, pkg) {
  function visit(path) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (/\.(?:[cm]?js|tsx?)$/.test(entry.name)) {
        const imports = readFileSync(file, 'utf8').matchAll(/(?:from\s*|import\s*\(|require\s*\()(['"])(@mosaic-base\/[a-z0-9-]+)/g);
        for (const match of imports) if (match[2] !== pkg.name && !edges(pkg)[match[2]]) throw new Error('Undeclared internal import in ' + pkg.name + ': ' + match[2]);
      }
    }
  }
  visit(directory);
}

function packageDirectory(owner, name) {
  // A dependency can deliberately be named like a Node builtin (events, util).
  // Ask for normal package lookup paths rather than the builtin's null lookup.
  for (const base of createRequire(join(owner, 'package.json')).resolve.paths('mosaic-package-lookup') || []) {
    const candidate = join(base, name, 'package.json');
    if (existsSync(candidate)) return dirname(realpathSync(candidate));
  }
  throw new Error('Install locked dependency before building kit: ' + name);
}

/** Installed runtime/peer closure plus explicit build tools; paths never enter the delivery manifest. */
function dependencyInventory(roots, internalNames, destination) {
  const visited = new Set(), rows = [];
  function visit(directory) {
    directory = realpathSync(directory); if (visited.has(directory)) return; visited.add(directory);
    const pkg = json(join(directory, 'package.json'));
    if (!internalNames.has(pkg.name)) {
      const output = join(destination, 'third-party', String(rows.length)), files = [];
      const preserve = path => {
        const target = join(output, relative(directory, path)); mkdirSync(dirname(target), { recursive: true }); cpSync(path, target); files.push(relative(destination, target));
      };
      const notices = (path, legalDirectory = false) => {
        for (const entry of readdirSync(path, { withFileTypes: true })) {
          if (entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
          const file = join(path, entry.name), notice = legalDirectory || legal.test(entry.name);
          if (entry.isDirectory()) notices(file, notice);
          else if (notice) preserve(file);
        }
      };
      notices(directory);
      if (!files.length) for (const name of readdirSync(directory)) if (/^readme(?:[._-]|$)/i.test(name) && lstatSync(join(directory, name)).isFile()) preserve(join(directory, name));
      rows.push({ name: pkg.name, version: pkg.version, license: pkg.license || null, files });
    }
    for (const [name] of Object.entries(edges(pkg))) {
      let dependency;
      try { dependency = packageDirectory(directory, name); }
      catch (error) { if (pkg.dependencies?.[name] && !pkg.optionalDependencies?.[name]) throw error; }
      if (dependency) visit(dependency);
    }
  }
  roots.forEach(visit);
  return rows.sort((a, b) => (a.name + a.version).localeCompare(b.name + b.version));
}

export function buildDeveloperKit({ out, repository = root, build = true }) {
  const target = resolve(out || '');
  if (!out || existsSync(target)) throw new Error('Choose a new developer-kit output directory; existing files are never replaced.');
  const plan = planDeveloperKit(repository), internal = new Map(plan.map(row => [row.pkg.name, row]));
  const stage = join(dirname(target), '.mosaic-kit-' + randomUUID()), output = join(stage, 'delivery');
  mkdirSync(output, { recursive: true }); mkdirSync(join(output, 'packages'));
  const environment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const voltaPnpm = join(homedir(), '.volta/bin/pnpm');
  const pnpm = existsSync(voltaPnpm) ? voltaPnpm : 'pnpm';
  environment.PATH = [dirname(process.execPath), ...(isAbsolute(pnpm) ? [dirname(pnpm)] : []), environment.PATH || ''].join(delimiter);
  const config = join(stage, 'npmrc'); writeFileSync(config, 'registry=https://registry.npmjs.org/\n');
  Object.assign(environment, { CI: 'true', NPM_CONFIG_USERCONFIG: config });
  try {
    if (build) for (const { pkg } of plan) {
      const task = pkg.scripts?.['build:mf'] ? 'build:mf' : 'build';
      execFileSync(pnpm, ['--filter', pkg.name, 'run', task], { cwd: repository, env: environment, stdio: 'inherit' });
    }
    const packages = [];
    for (const { pkg, directory } of plan) {
      const source = join(stage, pkg.name.split('/').at(-1)); mkdirSync(source);
      const metadata = Object.fromEntries(['name', 'version', 'description', 'license', 'engines', 'type', 'main', 'module', 'types', 'exports', 'typesVersions', 'sideEffects', 'browser', 'peerDependenciesMeta'].filter(key => pkg[key] !== undefined).map(key => [key, pkg[key]]));
      metadata.private = true;
      for (const kind of ['dependencies', 'optionalDependencies', 'peerDependencies']) if (pkg[kind]) metadata[kind] = Object.fromEntries(Object.entries(pkg[kind]).map(([name, version]) => {
        if (internal.has(name)) return [name, internal.get(name).pkg.version];
        if (kind === 'peerDependencies') return [name, version];
        return [name, json(join(packageDirectory(directory, name), 'package.json')).version];
      }));
      const files = pkg.files;
      if (!Array.isArray(files) || !files.length) throw new Error('Explicit publish files are required: ' + pkg.name);
      for (const file of files) {
        if (!/^[a-zA-Z0-9_.\/-]+$/.test(file) || file.includes('..') || !existsSync(join(directory, file))) throw new Error('Missing declared publish input: ' + pkg.name + '/' + file);
        copyPublished(join(directory, file), join(source, file), repository, file);
      }
      for (const [field, path] of Object.entries({ main: metadata.main, types: metadata.types })) if (path && !existsSync(resolve(source, path))) throw new Error('Missing package ' + field + ': ' + pkg.name);
      assertInternalImports(source, pkg);
      metadata.files = files;
      writeFileSync(join(source, 'package.json'), JSON.stringify(metadata, null, 2) + '\n');
      cpSync(join(repository, 'LICENSE'), join(source, 'LICENSE'));
      writeFileSync(join(source, 'README.md'), `# ${pkg.name}\n\n${pkg.description || 'Mosaic Base development package.'}\n\nDelivered in the Mosaic developer kit. Use its manifest and root overrides for installation. The kit is a local development artifact; it is not a public registry release. Runtime domain capabilities are selected through Shell/MF.\n`);
      const packed = JSON.parse(execFileSync(pnpm, ['pack', '--json', '--pack-destination', join(output, 'packages')], { cwd: source, env: environment, encoding: 'utf8' }));
      const tarball = join('packages', packed.filename.split('/').at(-1)), bytes = readFileSync(join(output, tarball));
      const entries = execFileSync('tar', ['-tzf', join(output, tarball)], { encoding: 'utf8' }).split('\n').filter(Boolean);
      if (entries.some(entry => !entry.startsWith('package/') || entry.split('/').includes('..') || blocked.test(entry))) throw new Error('Unexpected private content in ' + pkg.name);
      packages.push({ ...metadata, tarball, sha256: digest(bytes), integrity: 'sha512-' + digest(bytes, 'sha512'), bytes: bytes.length });
    }
    const toolchainSources = { next: 'packages/default-site', react: 'packages/default-site', 'react-dom': 'packages/default-site', webpack: 'packages/shell', typescript: 'packages/shell', '@types/node': 'packages/shell', '@types/react': 'packages/default-site', '@types/react-dom': 'packages/default-site' };
    const tools = Object.fromEntries(Object.entries(toolchainSources).map(([name, owner]) => [name, packageDirectory(join(repository, owner), name)]));
    const toolchain = { node: process.versions.node, pnpm: execFileSync(pnpm, ['--version'], { env: environment, encoding: 'utf8' }).trim(), ...Object.fromEntries(Object.entries(tools).map(([name, directory]) => [name, json(join(directory, 'package.json')).version])) };
    toolchain.containerNodeImage = /^FROM (node:[^\s]+) AS base$/m.exec(readFileSync(join(repository,'Dockerfile'),'utf8'))?.[1];
    // Next's URLPattern declarations require the standard DOM definitions in TS6.
    // SDK compilation keeps the installed compiler; the consumer locks its own toolchain.
    toolchain.consumerTypescript = '6.0.3';
    const buildOverrides = { 'webpack>schema-utils': json(join(packageDirectory(tools.webpack, 'schema-utils'), 'package.json')).version };
    if (!/^node:22\.\d+\.\d+-alpine$/.test(toolchain.containerNodeImage || '')) throw new Error('Declare a pinned Node22 container image in the platform Dockerfile.');
    const thirdParty = dependencyInventory([...plan.map(row => row.directory), ...Object.values(tools)], new Set(internal.keys()), output);
    const templates=join(output,'templates/records'),source=join(repository,'examples/mosaic-notes');mkdirSync(templates,{recursive:true});
    for(const file of [...applicationSourceFiles,'package.json']) {
      if(file==='tests') {
        mkdirSync(join(templates,'tests'));
        for(const test of readdirSync(join(source,'tests'))) if(/(?:\.test\.mjs|\.ts)$/.test(test) && lstatSync(join(source,'tests',test)).isFile()) cpSync(join(source,'tests',test),join(templates,'tests',test));
      } else cpSync(join(source,file),join(templates,file));
    }
    const templatePackage=json(join(templates,'package.json'));
    templatePackage.dependencies=Object.fromEntries(Object.entries(templatePackage.dependencies).map(([name])=>[name,internal.get(name)?.pkg.version||(()=>{throw new Error('Missing template dependency: '+name)})()]));
    writeFileSync(join(templates,'package.json'),JSON.stringify(templatePackage,null,2)+'\n');
    mkdirSync(join(output,'tools/records'),{recursive:true});
    cpSync(join(repository,'scripts/lib/app-generator.mjs'),join(output,'tools/app-generator.mjs'));
    cpSync(join(repository,'scripts/lib/consumer-generator.mjs'),join(output,'tools/consumer-generator.mjs'));
    for(const file of ['app-build.mjs','sdk-build.mjs','assets.mjs'])cpSync(join(repository,'scripts/developer-templates/records',file),join(output,'tools/records',file));
    cpSync(join(repository,'scripts/developer-templates/create-app.mjs'),join(output,'create-app.mjs'));
    cpSync(join(repository,'scripts/developer-templates/create-consumer.mjs'),join(output,'create-consumer.mjs'));
    copyPublished(join(repository,'scripts/developer-templates/consumer'),join(output,'templates/consumer'),repository,'templates/consumer');
    const sourceScope = [...plan.map(row => relative(repository, row.directory)), 'scripts/build-developer-kit.mjs', 'scripts/lib/developer-kit.mjs', 'scripts/lib/app-generator.mjs', 'scripts/lib/consumer-generator.mjs', 'scripts/developer-templates', 'examples/mosaic-notes'];
    const sourceDirty = !!execFileSync('git', ['status', '--porcelain', '--', ...sourceScope], {cwd:repository,encoding:'utf8'}).trim();
    const manifest = { format: 1, buildPerformed: build, sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim(), sourceDirty, dependencyInventoryScope: 'Installed SDK/build dependencies; independent consumers create their own lockfile.', toolchain, buildOverrides, roots: kitRootPackages, packages, thirdParty };
    cpSync(join(repository, 'LICENSE'), join(output, 'LICENSE'));
    writeFileSync(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    const installation=kitInstallConfiguration(manifest,'./');
    writeFileSync(join(output, 'install.json'), JSON.stringify({dependencies:installation.dependencies,pnpm:{overrides:installation.overrides}}, null, 2) + '\n');
    writeFileSync(join(output, 'README.md'), '# Mosaic Base developer kit\n\nLocal SDK tarballs, declarations, bootstrap and browser/Node MF distributions from the recorded source commit. No package has been published by this command. All internal dependencies must be resolved using the included root overrides; public dependencies require registry access. Keep manifest.json and LICENSE with these artifacts.\n\nGenerate a standalone starting application from any directory:\n\n```sh\nnode /path/to/kit/create-app.mjs --key my-journal --scope journal --out /path/to/new-project\ncd /path/to/new-project\npnpm install\npnpm test\npnpm build\npnpm typecheck\npnpm pack:sdk\n```\n\nUse an output outside an existing pnpm workspace. Existing targets and altered package checksums are rejected. The example publication/private-record model owns its SQLite migration; replace it with your own business model. See the generated README and app.mosaic.mjs for how to build, serve and approve the application declaration. Generation performs no registration and creates no credentials.\n');
    if (existsSync(target)) throw new Error('Output appeared while preparing; existing files were not changed.');
    renameSync(output, target);
    return { out: target, packages: packages.length, thirdParty: thirdParty.length, sourceCommit: manifest.sourceCommit };
  } finally { rmSync(stage, { recursive: true, force: true }); }
}
