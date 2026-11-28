const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createShell } = require('../dist/runtime');
const { createBrowserLocaleHost, readRequestLocale } = require('../dist/locale');
const provider = require('../dist/providers/locale');

function snapshot(locale, source = 'preference') {
  return { locale, fallbackLocale: 'en-US', supportedLocales: ['en-US', 'zh-CN'], source };
}
function reply(value) { return Response.json({ code: 200, data: value }); }
async function realShell(target, state) {
  const key = 'locale';
  return createShell({
    bootstrap: { appId: 'test', target, shell: 'shell', bindings: { 'platform.locale': key },
      modules: { [key]: { key, target, enabled: true, entry: 'https://example.test/mf', expose: './locale' } } },
    host: { capabilityOptions: { 'platform.locale': state } },
    loadModule: async () => provider,
  });
}

test('a write outlives its Shell and other Shells share updates in submission order', async () => {
  const seen = [];
  let startWrite, finishFirst;
  const started = new Promise(resolve => { startWrite = resolve; });
  const store = createBrowserLocaleHost(snapshot('en-US', 'browser'), async (path, options) => {
    assert.equal(path, '/api/public/locale');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.method, 'PUT');
    const { locale } = JSON.parse(options.body);
    seen.push(locale);
    if (seen.length === 1) {
      startWrite();
      await new Promise(resolve => { finishFirst = resolve; });
    }
    if (seen.length === 3) return new Response('', { status: 503 });
    return reply(snapshot(locale));
  });
  const a = await realShell('browser', store), b = await realShell('browser', store);
  const first = await a.getSdk('platform.locale'), second = await b.getSdk('platform.locale');
  const received = [];
  const disposedCalls = [];
  first.subscribe(locale => disposedCalls.push(locale));
  const stop = second.subscribe(locale => received.push(locale));
  const pending = first.setLocale('zh-CN');
  await started;
  const after = second.setLocale('en-US');
  await a.dispose();
  finishFirst();
  await Promise.all([pending, after]);
  assert.deepEqual(received, ['zh-CN', 'en-US']);
  assert.deepEqual(disposedCalls, []);
  const restarted = await realShell('browser', store);
  assert.equal((await restarted.getSdk('platform.locale')).getLocale(), 'en-US');
  await assert.rejects(second.setLocale('zh-CN'), /503/);
  assert.equal(second.getLocale(), 'en-US');
  stop();
  await second.setLocale('zh-CN');
  assert.deepEqual(received, ['zh-CN', 'en-US']);
  await Promise.all([b.dispose(), restarted.dispose()]);
});

test('cold browser boot shares one read, then a same-value explicit selection still writes', async () => {
  const calls = [];
  const store = createBrowserLocaleHost(undefined, async (_path, options) => {
    calls.push(options.method);
    return reply(snapshot('zh-CN', options.method === 'GET' ? 'browser' : 'preference'));
  });
  const scopes = await Promise.all([realShell('browser', store), realShell('browser', store)]);
  const [one, two] = await Promise.all(scopes.map(scope => scope.getSdk('platform.locale')));
  assert.equal(one.getLocale(), 'zh-CN');
  assert.equal(two.getLocale(), 'zh-CN');
  await one.setLocale('zh-CN');
  assert.deepEqual(calls, ['GET', 'PUT']);
  await Promise.all(scopes.map(scope => scope.dispose()));
});

test('SSR forwards just the locale cookie and browser hint, producing a per-request read-only SDK', async () => {
  const headers = new Headers({ cookie: 'session=opaque; mosaic_locale=zh-CN; theme=dark', 'accept-language': 'en-US', authorization: 'opaque' });
  const zh = await readRequestLocale({ apiBaseUrl: 'https://core.test/api/', headers, request: async (url, options) => {
    assert.equal(url, 'https://core.test/api/public/locale');
    assert.deepEqual([...options.headers], [['accept-language', 'en-US'], ['cookie', 'mosaic_locale=zh-CN']]);
    assert.equal(options.cache, 'no-store');
    return reply(snapshot('zh-CN'));
  } });
  const en = await readRequestLocale({ apiBaseUrl: 'https://core.test/api', headers, request: async () => new Response('', { status: 503 }) });
  const a = await realShell('node', zh), b = await realShell('node', en);
  assert.equal((await a.getSdk('platform.locale')).getLocale(), 'zh-CN');
  const fallback = await b.getSdk('platform.locale');
  assert.equal(fallback.getLocale(), 'en-US');
  assert.equal(fallback.setLocale, undefined);
  assert.deepEqual(fallback.getSupportedLocales(), []);
  await Promise.all([a.dispose(), b.dispose()]);
});

test('SSR and browser accept runtime language tags with regions and scripts', async () => {
  const supportedLocales = ['en-US', 'ar', 'ja-JP', 'sr-Latn', 'he'];
  const headers = new Headers({ cookie: 'session=opaque; mosaic_locale=SR-latn' });
  const initial = await readRequestLocale({ apiBaseUrl: 'https://core.test/api', headers, request: async (_, options) => {
    assert.deepEqual([...options.headers], [['cookie', 'mosaic_locale=sr-Latn']]);
    return reply({ ...snapshot('sr-Latn'), supportedLocales });
  } });
  assert.equal(initial.locale, 'sr-Latn');
  const host = createBrowserLocaleHost(initial, async (_, options) => {
    assert.deepEqual(JSON.parse(options.body), { locale: 'iw' });
    return reply({ ...snapshot('he'), supportedLocales });
  });
  const changes = [];
  host.subscribe(locale => changes.push(locale));
  await host.setLocale('iw');
  assert.equal(host.getLocale(), 'he');
  assert.deepEqual(host.getSupportedLocales(), supportedLocales);
  assert.deepEqual(changes, ['he']);
});
