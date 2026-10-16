import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root = resolve(import.meta.dirname, '../../..');
const portal = resolve(root, 'packages/optimus-next');
const requirePortal = createRequire(join(portal, 'package.json'));
const ts = requirePortal('typescript');
const source = await readFile(join(portal, 'src/components/docs/examples.ts'), 'utf8');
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
    const endpoint = process.argv[2] || 'http://localhost:8084/api';
    const client = load('server').createPublicReader(endpoint);
    const site = await load('site').readSite(endpoint, 'en-US');
    assert(site.title);
    const list = await client.article.list({ language: 'en-US', page: 1, pageSize: 5 });
    assert(Array.isArray(list.items));
    if (list.items.length) assert.equal((await load('articles').readArticle(endpoint, list.items[0].slug)).title, list.items[0].title);
    assert.equal(await load('articles').readArticle(endpoint, 'mosaic-docs-missing-article'), null);
    const messages = await client.i18n.load('portal', 'en-US');
    assert.equal(typeof messages['blog.searchPlaceholder'], 'string');
    const session = await load('authServer').readRequestUser(endpoint, new Headers());
    assert.equal(session.error, null);
    assert.equal(session.data.user, null);
    const failure = await load('errors').loadWithFeedback('http://127.0.0.1:1/api');
    assert.equal(failure.state, 'unavailable');
    console.log(JSON.stringify({ compiledExamples: paths.length, realChecks: ['site', 'article list/detail', 'missing detail', 'translations', 'anonymous request-scoped AuthSDK', 'network failure feedback'] }));
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
