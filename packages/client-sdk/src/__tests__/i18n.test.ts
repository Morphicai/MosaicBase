import { test } from 'node:test';
import assert from 'node:assert/strict';
import { I18nSDK } from '../business/I18nSDK';
import { BaseHttpService } from '../http/BaseHttpService';
function fixture() {
  let calls = 0, value = 'one', fail = false;
  const http = { async get(url: string) { calls++; const u = new URL(url, 'http://test'); if (fail) throw new Error('offline'); return { code: 200, data: { namespace: decodeURIComponent(u.pathname.split('/').pop()!), locale: u.searchParams.get('locale'), messages: { key: value + u.searchParams.get('locale') } } }; } };
  return { http: http as unknown as BaseHttpService, calls: () => calls, change: () => { value = 'two'; }, offline: () => { fail = true; } };
}
test('namespace and locale caches are separate, caller mutation does not poison cache', async () => {
  const f = fixture(), sdk = new I18nSDK(f.http);
  const result = await sdk.load('portal', 'en-US'); result.key = 'changed';
  assert.equal((await sdk.load('portal', 'en-US')).key, 'oneen-US');
  assert.equal((await sdk.load('portal', 'zh-CN')).key, 'onezh-CN');
  await sdk.load('other', 'en-US'); assert.equal(f.calls(), 3);
});
test('resolved locale metadata shares the existing cache and is isolated from callers', async () => {
  let calls = 0;
  const sdk = new I18nSDK({ get: async () => {
    calls++;
    return { code: 200, data: {
      namespace: 'portal', locale: 'ar', messages: { 'nav.news': 'News' }, resolvedLocales: { 'nav.news': 'en-US' },
    } };
  } } as unknown as BaseHttpService);
  const copy = await sdk.loadResolved('portal', 'ar');
  assert.equal(copy.resolvedLocales?.['nav.news'], 'en-US');
  copy.resolvedLocales!['nav.news'] = 'ar';
  assert.equal((await sdk.loadResolved('portal', 'ar')).resolvedLocales?.['nav.news'], 'en-US');
  assert.deepEqual(await sdk.load('portal', 'ar'), { 'nav.news': 'News' });
  assert.equal(calls, 1);
});
test('exact reads have their own cache and reject incorrect language metadata', async () => {
  let calls = 0;
  let language = 'fr';
  const sdk = new I18nSDK({ get: async (path: string) => {
    calls++;
    const exact = path.endsWith('&exact=true');
    return { code: 200, data: { namespace: 'portal', locale: 'fr',
      messages: { key: exact ? 'Bonjour' : 'Hi' }, resolvedLocales: { key: exact ? language : 'en-US' } } };
  } } as any);
  assert.deepEqual(await sdk.load('portal', 'fr'), { key: 'Hi' });
  await Promise.all([sdk.loadExact('portal', 'fr'), sdk.loadExact('portal', 'fr')]);
  assert.equal(calls, 2);
  language = 'en-US';
  await assert.rejects(sdk.refreshExact('portal', 'fr'), /exact-language/);
  assert.deepEqual(await sdk.load('portal', 'fr'), { key: 'Hi' });
});
test('clearing or expiration reloads changed values', async () => {
  const f = fixture(), sdk = new I18nSDK(f.http);
  await sdk.load('portal'); f.change(); sdk.clearCache(); assert.equal(await sdk.t('portal', 'key'), 'twozh-CN');
  const uncached = new I18nSDK(f.http, { cacheTtlMs: 0 }); await uncached.load('portal'); await uncached.load('portal'); assert.equal(f.calls(), 4);
});
test('concurrent identical reads share a request; different languages do not', async () => {
  const f = fixture(), sdk = new I18nSDK(f.http);
  await Promise.all([sdk.load('portal', 'en-US'), sdk.load('portal', 'en-US'), sdk.load('portal', 'zh-CN')]); assert.equal(f.calls(), 2);
});
test('malformed responses and transport failures reject instead of caching empty success', async () => {
  const sdk = new I18nSDK({ get: async () => ({ code: 200, data: { namespace: 'wrong', locale: 'en-US', messages: {} } }) } as any);
  await assert.rejects(sdk.load('portal', 'en-US'));
  const f = fixture(); f.offline(); await assert.rejects(new I18nSDK(f.http).load('portal'));
});

test('an older in-flight response cannot repopulate cache after clearing', async () => {
  const replies: Array<(value: unknown) => void> = [];
  const http = { get: () => new Promise(resolve => replies.push(resolve)) } as unknown as BaseHttpService;
  const sdk = new I18nSDK(http);
  const response = (value: string) => ({ code: 200, data: { namespace: 'portal', locale: 'en-US', messages: { key: value } } });
  const old = sdk.load('portal', 'en-US'); sdk.clearCache();
  const current = sdk.load('portal', 'en-US');
  replies[1](response('new')); assert.equal((await current).key, 'new');
  replies[0](response('old')); assert.equal((await old).key, 'old');
  assert.equal((await sdk.load('portal', 'en-US')).key, 'new'); assert.equal(replies.length, 2);
});

test('refresh skips only its selected cache and pending request, leaving other locales/namespaces intact', async () => {
  const f = fixture(), sdk = new I18nSDK(f.http);
  await sdk.load('portal', 'en-US'); await sdk.load('portal', 'zh-CN'); await sdk.load('other', 'en-US');
  f.change();
  assert.equal((await sdk.refresh('portal', 'en-US')).key, 'twoen-US');
  assert.equal((await sdk.load('portal', 'zh-CN')).key, 'onezh-CN');
  assert.equal((await sdk.load('other', 'en-US')).key, 'oneen-US');
  assert.equal(f.calls(), 4);
});
test('a refreshed value wins over an older in-flight response and a failed refresh remains retryable', async () => {
  const replies: Array<{ yes(value: unknown): void; no(reason: unknown): void }> = [];
  const sdk = new I18nSDK({ get: () => new Promise((yes, no) => replies.push({ yes, no })) } as any);
  const response = (value: string) => ({ code: 200, data: { namespace: 'portal', locale: 'en-US', messages: { key: value } } });
  const old = sdk.load('portal', 'en-US'), fresh = sdk.refresh('portal', 'en-US');
  replies[1].yes(response('fresh')); assert.equal((await fresh).key, 'fresh');
  replies[0].yes(response('old')); assert.equal((await old).key, 'old');
  assert.equal((await sdk.load('portal', 'en-US')).key, 'fresh');
  const failed = sdk.refresh('portal', 'en-US'); replies[2].no(new Error('offline')); await assert.rejects(failed, /offline/);
  const retry = sdk.load('portal', 'en-US'); replies[3].yes(response('retry')); assert.equal((await retry).key, 'retry');
});
test('missing prototype-shaped keys still produce string fallbacks', async () => {
  const f = fixture(), sdk = new I18nSDK(f.http);
  assert.equal(await sdk.t('portal', 'constructor'), 'constructor');
  assert.equal(await sdk.t('portal', 'toString'), 'toString');
});
