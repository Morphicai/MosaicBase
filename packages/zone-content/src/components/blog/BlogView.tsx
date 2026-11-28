'use client';

import { useRef, useState } from 'react';
import { AppLink, RichTextContent } from '@mosaic-base/site-kit/ui';
import { useSiteRuntime } from '@mosaic-base/site-kit/browser';
import { nativeLanguageName } from '@mosaic-base/site-kit';
import { ArticlePromotion } from '../article/ArticlePromotion';
import type { readBlog } from '../../lib/blog';

type View = NonNullable<Awaited<ReturnType<typeof readBlog>>>;
const responseType = 'application/vnd.mosaic.content-blog+json';

export function BlogView({ initial, keyword, fixedLanguage }: { initial: View; keyword: string; fixedLanguage?: string }) {
  const { getSdk } = useSiteRuntime();
  const [view, setView] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  const [absent, setAbsent] = useState(false);
  const inFlight = useRef(false);
  const pendingChoice = useRef<string | undefined>(undefined);
  const zh = view.uiLanguage === 'zh-CN';
  const data = view.data;
  const base = fixedLanguage ? '/' + fixedLanguage + '/blog' : '/blog';

  async function change(locale: string, retry = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed('');
    try {
      if (!retry) {
        await (await getSdk('platform.locale')).setLocale(locale);
        pendingChoice.current = locale;
      }
      const response = await fetch(window.location.href, { cache: 'no-store', headers: { Accept: responseType } });
      if (response.status === 404) {
        setAbsent(true);
        pendingChoice.current = undefined;
        return;
      }
      if (!response.ok || !response.headers.get('content-type')?.startsWith(responseType)) throw new Error('Content unavailable');
      const next: View = await response.json();
      if (next.preference.locale !== locale || next.data.kind !== data.kind) throw new Error('Unexpected content response');
      document.documentElement.lang = next.uiLanguage;
      document.title = next.title;
      setAbsent(false);
      setView(next);
      pendingChoice.current = undefined;
    } catch {
      setFailed(locale);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }
  const pageHref = (number: number) => base + '?' + new URLSearchParams({ ...(keyword ? { q: keyword } : {}), page: String(number) });
  return <div className="mx-auto max-w-4xl px-6 py-10">
    <nav className="mb-8 flex items-center justify-between gap-4" aria-label={zh ? '博客导航' : 'Blog navigation'}>
      <div className="flex gap-4"><a href="/">{zh ? '首页' : 'Home'}</a><AppLink href={base}>{view.copy.blog}</AppLink></div>
      {!fixedLanguage && view.preference.supportedLocales.length > 1 && <label>
        <span className="sr-only">{view.copy.language}</span>
        <select value={view.preference.locale} disabled={saving} onChange={e => void change(e.target.value)} className="rounded-md border bg-background px-2 py-1">
          {view.preference.supportedLocales.map(locale => <option key={locale} lang={locale} value={locale}>{nativeLanguageName(locale)}</option>)}
        </select>
      </label>}
    </nav>
    {failed && <p role="alert" className="mb-6">
      {zh ? '暂时无法切换语言。' : 'Could not switch language.'}{' '}
      <button type="button" className="underline" onClick={() => void change(failed, pendingChoice.current === failed)}>{zh ? '重试' : 'Retry'}</button>
    </p>}
    {absent ? <h1>{zh ? '文章不存在或已撤下' : 'Article not found'}</h1> : data.kind === 'list' ? <>
      <h1 className="text-4xl font-semibold">{view.title}</h1>
      <form action={base} className="my-6 flex flex-wrap items-end gap-3">
        <label className="grid gap-2">{zh ? '搜索文章' : 'Search articles'}
          <input name="q" defaultValue={keyword} placeholder={view.copy.searchPlaceholder} maxLength={150} className="rounded-md border bg-background px-3 py-2" />
        </label>
        <button className="rounded-md border px-3 py-2">{view.copy.searchButton}</button>
      </form>
      {data.items.length === 0 ? <p>{zh ? '没有找到文章。' : 'No articles found.'}</p> : <ul className="divide-y border-y">
        {data.items.map(article => <li key={article.id} className="py-5" lang={article.language} dir="auto">
          <h2 className="text-xl font-medium"><AppLink href={base + '/' + encodeURIComponent(fixedLanguage ? article.slug : article.id)}>{article.title}</AppLink></h2>
          {article.summary && <p className="mt-1 text-muted-foreground">{article.summary}</p>}
        </li>)}
      </ul>}
      {data.totalPages > 1 && <nav className="mt-6 flex gap-6" aria-label={zh ? '分页' : 'Pagination'}>
        {data.page > 1 && <AppLink href={pageHref(data.page - 1)}>{view.copy.previous}</AppLink>}
        <span>{data.page} / {data.totalPages}</span>
        {data.page < data.totalPages && <AppLink href={pageHref(data.page + 1)}>{view.copy.next}</AppLink>}
      </nav>}
    </> : data.kind === 'detail' ? <>
      {data.fallback && <p role="status" className="mb-3">{zh ? '所选语言暂无译文，以下为原文。' : 'Translation unavailable. The original is shown below.'}</p>}
      <article lang={data.article.language} dir="auto">
        <h1 className="mb-5 text-4xl font-semibold">{data.article.title}</h1>
        {data.article.summary && <p className="mb-6 text-lg text-muted-foreground">{data.article.summary}</p>}
        <RichTextContent content={data.article.content || ''} />
        <ArticlePromotion promotion={data.article.promotion} />
      </article>
    </> : null}
  </div>;
}

export function BlogUnavailable({ language }: { language: string }) {
  const zh = language.startsWith('zh');
  return <div className="mx-auto max-w-4xl px-6 py-10">
    <h1 className="text-2xl font-semibold">{zh ? '暂时无法读取博客' : 'Blog temporarily unavailable'}</h1>
    <button type="button" className="mt-4 underline" onClick={() => window.location.reload()}>{zh ? '重试' : 'Retry'}</button>
  </div>;
}
