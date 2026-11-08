import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root = resolve(import.meta.dirname, '../../..');
const portal = resolve(root, 'packages/default-site');
const docs = resolve(root, 'packages/zone-content');
const requirePortal = createRequire(join(portal, 'package.json'));
const ts = requirePortal('typescript');
// 文档内容已随 split-c-end-business 迁入 zone-content;示例编译校验跟着内容走。
const source = await readFile(join(docs, 'src/components/docs/examples.ts'), 'utf8');
const exported = {};
new Function('exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exported);
const directory = await mkdtemp(join(portal, '.doc-examples-'));
try {
  const paths = [];
  for (const [name, source] of Object.entries(exported.examples)) {
    const path = join(directory, name + (name === 'authUi' ? '.tsx' : '.ts'));
    await writeFile(path, source); paths.push(path);
  }
  const options = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10, jsx: ts.JsxEmit.ReactJSX,
    strict: true, noEmit: true, skipLibCheck: true, esModuleInterop: true,
    baseUrl: root,
    paths: {
      '@mosaic-base/server-sdk': ['packages/server-sdk/dist/index.d.ts'],
      '@mosaic-base/platform-client': ['packages/platform-client/dist/index.d.ts'],
      '@mosaic-base/admin-embed': ['packages/admin-embed/index.d.ts'],
    },
  };
  const program = ts.createProgram(paths, options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) {
    console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, { getCanonicalFileName: value => value, getCurrentDirectory: () => root, getNewLine: () => '\n' }));
    throw Error('Documentation examples do not match current SDK types.');
  }
  if (process.argv.includes('--compile-only')) {
    console.log(JSON.stringify({ compiledExamples: paths.length, realChecks: [] }));
  } else {
    const load = name => {
      const result = {};
      const code = ts.transpileModule(exported.examples[name], { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
      new Function('require', 'exports', code)(requirePortal, result);
      return result;
    };
    const endpoint = process.env.MOSAIC_API_URL;
    if (!endpoint || !process.env.MOSAIC_SERVICE_KEY || !process.env.MOSAIC_SERVICE_IDENTITY_SECRET) throw Error('Runtime checks require explicit isolated API/service configuration');
    const { OptimusServerSdk } = requirePortal('@mosaic-base/server-sdk');
    const owner = new OptimusServerSdk({ baseUrl: endpoint, serviceKey: process.env.MOSAIC_SERVICE_KEY, serviceIdentitySecret: process.env.MOSAIC_SERVICE_IDENTITY_SECRET });
    const configuration = await owner.getShellBootstrap(process.env.MOSAIC_APP_ID || 'mosaic-site');
    const client = await load('server').createPublicReader(configuration.node, endpoint);
    try {
      const site = await load('site').readSite(client, 'en-US'); assert(site.title);
      const list = await (await client.getSdk('content.articles')).list({ language: 'en-US', page: 1, pageSize: 5 });
      assert(Array.isArray(list.items));
      if (list.items.length) assert.equal((await load('articles').readArticle(client, list.items[0].slug)).title, list.items[0].title);
      assert.equal(await load('articles').readArticle(client, 'mosaic-docs-missing-article'), null);
      assert.equal(typeof await load('i18n').readSearchHint(client, 'en-US'), 'string');
    } finally { await client.dispose(); }
    const { startShell } = requirePortal('@mosaic-base/shell/bootstrap');
    const { createNodeModuleLoader } = requirePortal('@mosaic-base/shell/node');
    const authShell = await startShell({ bootstrap: configuration.node, loader: createNodeModuleLoader(), host: { apiBaseUrl: endpoint, capabilityOptions: { 'auth.client': { realmKey: 'default-client' } } } });
    try { const session = await load('authServer').readRequestUser(authShell); assert.equal(session.error, null); assert.equal(session.data.user, null); }
    finally { await authShell.dispose(); }
    const broken = await load('server').createPublicReader(configuration.node, 'http://127.0.0.1:1/api');
    try { assert.equal((await load('errors').loadWithFeedback(broken)).state, 'unavailable'); }
    finally { await broken.dispose(); }
    console.log(JSON.stringify({ compiledExamples: paths.length, realChecks: ['site', 'article list/detail', 'missing detail', 'translations', 'anonymous request-scoped AuthSDK', 'network failure feedback'] }));
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
