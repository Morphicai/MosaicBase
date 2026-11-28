'use client';

import { useRef, useState } from 'react';
import { AppLink } from '@mosaic-base/site-kit/ui';
import { useSiteRuntime } from '@mosaic-base/site-kit/browser';
import { nativeLanguageName } from '@mosaic-base/site-kit';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, FileText, FolderOpen, Megaphone, Newspaper, Search } from 'lucide-react';
import { ArticleContent } from '../article/ArticleContent';
import { ArticleList } from '../article/ArticleList';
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
  const base = view.base;
  const section = base.endsWith('/blog') ? 'blog' : base.endsWith('/news') ? 'news' : base.endsWith('/announcements') ? 'announcements' : 'article';
  const Icon = section === 'blog' ? BookOpen : section === 'news' ? Newspaper : section === 'announcements' ? Megaphone : FolderOpen;
  const listHref = view.listHref;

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
  const pageHref = (number: number) => listHref + '?' + new URLSearchParams({ ...(keyword ? { q: keyword } : {}), page: String(number) });
  return <main className="publication-shell">
    <nav className="publication-bar" aria-label={section === 'blog' ? (zh ? '博客导航' : 'Blog navigation') : (zh ? '内容导航' : 'Content navigation')}>
      <div className="publication-crumbs">
        <a href="/">{zh ? '首页' : 'Home'}</a><span aria-hidden="true">/</span>
        <AppLink href={base}><Icon size={16} aria-hidden />{view.copy.blog}</AppLink>
      </div>
      {!fixedLanguage && view.preference.supportedLocales.length > 1 && <label>
        <span className="sr-only">{view.copy.language}</span>
        <select className="publication-control" value={view.preference.locale} disabled={saving} onChange={e => void change(e.target.value)}>
          {view.preference.supportedLocales.map(locale => <option key={locale} lang={locale} value={locale}>{nativeLanguageName(locale)}</option>)}
        </select>
      </label>}
    </nav>
    {failed && <p role="alert" className="publication-notice">
      {zh ? '暂时无法切换语言。' : 'Could not switch language.'}{' '}
      <button type="button" className="underline" onClick={() => void change(failed, pendingChoice.current === failed)}>{zh ? '重试' : 'Retry'}</button>
    </p>}
    {absent ? <Empty title={zh ? '文章不存在或已撤下' : 'Article not found'} heading /> : data.kind === 'detail' ? <>
      {data.fallback && <p role="status" className="publication-notice">{zh ? '所选语言暂无译文，以下为原文。' : 'Translation unavailable. The original is shown below.'}</p>}
      <ArticleContent article={data.article} language={view.preference.locale} back={{ href: listHref, label: view.copy.blog }} />
    </> : <>
      <header className="publication-hero">
        <span className="publication-kicker"><Icon size={17} aria-hidden />{zh ? '内容中心' : 'Publications'}</span>
        <h1>{view.title}</h1>
        {view.description && <p>{view.description}</p>}
      </header>
      {data.kind === 'directory' ? data.sections.length ? <ul className="publication-directory">
        {data.sections.map(category => {
          const icons = { 'book-open': BookOpen, newspaper: Newspaper, megaphone: Megaphone, 'file-text': FileText };
          const CategoryIcon = category.icon && Object.hasOwn(icons, category.icon) ? icons[category.icon as keyof typeof icons] : FolderOpen;
          return <li key={category.id}>
            <AppLink className="publication-category" href={base + '/' + category.id}>
              <span className="publication-category-icon"><CategoryIcon size={21} aria-hidden /></span>
              <div><h2>{category.name}</h2>{category.description && <p>{category.description}</p>}</div>
              <ArrowUpRight size={18} aria-hidden />
            </AppLink>
          </li>;
        })}
      </ul> : <Empty title={zh ? '暂无公开分类。' : 'No public categories yet.'} /> : data.kind === 'list' ? <>
        <div className="publication-toolbar">
          <form action={listHref}>
            <label className="publication-search">
              <Search size={17} aria-hidden />
              <span className="sr-only">{zh ? '搜索文章' : 'Search articles'}</span>
              <input name="q" key={keyword} defaultValue={keyword} placeholder={view.copy.searchPlaceholder} maxLength={150} />
            </label>
            <button className="publication-control publication-submit" type="submit">{view.copy.searchButton}</button>
          </form>
          {keyword && <AppLink href={listHref} className="publication-control">{zh ? '清除搜索' : 'Clear search'}</AppLink>}
        </div>
        {data.items.length ? <ArticleList articles={data.items} locale={view.preference.locale} section={section}
          variant={view.layout} href={item => view.detailPrefix + '/' + encodeURIComponent(fixedLanguage ? item.slug : item.id)} />
          : <Empty title={keyword ? (zh ? '未找到匹配的文章' : 'No matching articles') : (zh ? '暂无已发布文章' : 'No published articles yet')} />}
        {data.totalPages > 1 && <nav className="publication-pages" aria-label={zh ? '分页' : 'Pagination'}>
          {data.page > 1 && <AppLink className="publication-control" href={pageHref(data.page - 1)}><ArrowLeft size={15} aria-hidden />{view.copy.previous}</AppLink>}
          <span>{data.page} / {data.totalPages}</span>
          {data.page < data.totalPages && <AppLink className="publication-control" href={pageHref(data.page + 1)}>{view.copy.next}<ArrowRight size={15} aria-hidden /></AppLink>}
        </nav>}
      </> : null}
    </>}
  </main>;
}

function Empty({ title, heading }: { title: string; heading?: boolean }) {
  const Heading = heading ? 'h1' : 'h2';
  return <div className="publication-empty"><FileText size={29} aria-hidden /><Heading>{title}</Heading></div>;
}

export function BlogUnavailable({ language, root = 'blog' }: { language: string; root?: string }) {
  const zh = language.startsWith('zh');
  return <main className="publication-shell">
    <Empty heading title={root === 'blog' ? (zh ? '暂时无法读取博客' : 'Blog temporarily unavailable') : (zh ? '暂时无法读取内容' : 'Content temporarily unavailable')} />
    <button type="button" className="publication-control" onClick={() => window.location.reload()}>{zh ? '重试' : 'Retry'}</button>
  </main>;
}
