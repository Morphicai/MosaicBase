import Link from 'next/link';
import { cmsText, resolvePortalText } from '@/lib/cms-text';
import { uiText } from '@/lib/ui-text';
import { I18nClientDemo } from './i18n-client-demo';
export const metadata = { title: '多语言词条 API 与 SDK' };
export default async function I18nDocs({ searchParams }: { searchParams: Promise<{ locale?: string }> }) {
  const query = await searchParams;
  const locale = query.locale === 'en-US' ? 'en-US' : 'zh-CN';
  const zh = locale === 'zh-CN';
  const resolved = resolvePortalText(await cmsText(locale), uiText(locale));
  return <div className="mx-auto max-w-4xl space-y-8 px-6 py-10">
    <div className="flex gap-4"><Link href="?locale=zh-CN">中文</Link><Link href="?locale=en-US">English</Link></div>
    <h1 className="text-3xl font-semibold">{zh ? '多语言词条：后台维护，前台使用' : 'Translations: manage once, consume through the SDK'}</h1>
    <p>{zh ? '在后台「多语言词条」选择 portal 命名空间，创建 blog.searchPlaceholder，填写中文和英文。此页面和博客搜索框使用同一份 SDK 文案。' : 'In Translations, choose the portal namespace and create blog.searchPlaceholder with Chinese and English copy. This page and the blog search field use the same SDK reader.'}</p>
    <section className="space-y-3"><h2 className="text-xl font-semibold">{zh ? '服务端渲染（SSR）' : 'Server rendering (SSR)'} ({locale})</h2><p data-testid="sdk-i18n-value" className="rounded-lg border p-4">{resolved.searchPlaceholder}</p><Link className="underline" href={`/${locale}/blog`}>{zh ? '打开博客查看效果' : 'See it in the blog'}</Link></section>
    <I18nClientDemo initialLocale={locale} />
    <section className="space-y-3"><h2 className="text-xl font-semibold">API</h2><pre className="overflow-x-auto rounded-lg bg-slate-950 p-4 text-sm text-slate-100">GET /api/i18n/portal?locale=en-US</pre><p>{zh ? '匿名读取返回 {code:200,data:{namespace,locale,messages}}。键相对于命名空间：blog.searchPlaceholder，不重复加 portal 前缀。' : 'Anonymous reads return {code:200,data:{namespace,locale,messages}}. Keys are relative to their namespace: blog.searchPlaceholder, without a repeated portal prefix.'}</p></section>
    <section className="space-y-3"><h2 className="text-xl font-semibold">SDK</h2><pre className="overflow-x-auto rounded-lg bg-slate-950 p-4 text-sm text-slate-100">{`import { BaseHttpService, I18nSDK } from '@optimus/client-sdk';

// CSR: same-origin proxy. This reader caches completed results for 60 seconds.
const sdk = new I18nSDK(new BaseHttpService({ baseURL: '/api' }));
const messages = await sdk.load('portal', 'en-US');
const label = messages['blog.searchPlaceholder'] ?? 'Search articles…';
sdk.clearCache(); // reload after editing

// Server-side: configure the actual absolute API origin.
const serverSdk = new I18nSDK(
  new BaseHttpService({ baseURL: 'https://your-site.example/api' }),
  { cacheTtlMs: 0 } // read current copy on each server request
);`}</pre></section>
    <section className="space-y-3"><h2 className="text-xl font-semibold">{zh ? '回退、缓存和导入' : 'Fallbacks, cache and import'}</h2><p>{zh ? '目标语言为空时公开 API 回退中文源文；API 不可用时应用使用内置文本。SDK 默认缓存 60 秒，可用 cacheTtlMs 调整或 clearCache 清除。导出文件可直接回导，包含 namespace、entries、全部译文与备注。覆盖只替换文件中的同名键，其他键保留。' : 'The API falls back to Chinese source text when a target is blank. Applications keep built-in copy when the API is unavailable. SDK cache defaults to 60 seconds; use cacheTtlMs or clearCache. Export files restore namespaces, translations and remarks. Replace mode changes matching keys and keeps unlisted entries.'}</p></section>
  </div>;
}
