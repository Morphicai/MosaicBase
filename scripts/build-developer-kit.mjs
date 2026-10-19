import { buildDeveloperKit, planDeveloperKit } from './lib/developer-kit.mjs';
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--plan') {
  console.log(JSON.stringify(planDeveloperKit().map(({ pkg }) => ({name:pkg.name,version:pkg.version,dependencies:pkg.dependencies,peerDependencies:pkg.peerDependencies,files:pkg.files})),null,2));
} else if ((args.length === 2 || args.length === 3 && args[2] === '--skip-build') && args[0] === '--out') {
  console.log(JSON.stringify(buildDeveloperKit({out:args[1],build:!args.includes('--skip-build')})));
} else throw new Error('Usage: node scripts/build-developer-kit.mjs --plan | --out NEW_DIRECTORY [--skip-build]');
