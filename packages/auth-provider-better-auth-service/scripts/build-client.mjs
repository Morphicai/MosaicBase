import { build } from 'esbuild';
await build({ entryPoints: [new URL('../src/browser/auth-client.mjs', import.meta.url).pathname], bundle: true, minify: true, format: 'esm', platform: 'browser', target: ['es2022'], outfile: new URL('../dist/auth-client.js', import.meta.url).pathname });
