'use client';

import { AppLink, SiteText } from '@mosaic-base/site-kit/ui';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, FileText, FolderOpen, Megaphone, Newspaper, Search } from 'lucide-react';
import { ArticleContent } from '../article/ArticleContent';
import { ArticleList } from '../article/ArticleList';
import type { ContentView } from '../../lib/blog';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { useContentView } from './ContentLayout';

export function BlogView({ initial, keyword, fixedLanguage }: { initial: ContentView; keyword: string; fixedLanguage?: string }) {
  const { view, copy, nav, homeHref } = useContentView(initial);
  if (!view) return <div className="site-container publication-shell">
    <Empty title={copy['content.notFound']} heading />
  </div>;
  const data = view.data;
  const base = view.base;
  const listHref = view.listHref;
  const locale = fixedLanguage ?? view.preference.locale;
  const sectionLinks = fixedLanguage ? [] : nav.filter(link => link.publication);

  const pageHref = (number: number) => listHref + '?' + new URLSearchParams({ ...(keyword ? { q: keyword } : {}), page: String(number) });
  return <div className={`site-container publication-shell${data.kind === 'detail' ? ' publication-detail-shell' : ''}`}>
    {(data.kind === 'detail' || listHref !== base) && <nav className="publication-crumbs" aria-label={copy['nav.breadcrumb']}>
      {homeHref && <><AppLink href={homeHref}><SiteText copy={copy} label="content.home" /></AppLink><span aria-hidden="true">/</span></>}
      <AppLink href={base}>{view.sectionLabel}</AppLink>
    </nav>}
    {data.kind === 'detail' ? <>
      {data.fallback && <p role="status" className="publication-notice"><SiteText copy={copy} label="content.original" /></p>}
      <ArticleContent article={data.article} language={locale} copy={copy} back={{ href: listHref, label: view.sectionLabel }} />
    </> : <>
      <header className="publication-hero">
        <h1 className="site-title"><bdi>{view.title}</bdi></h1>
        {view.description && <p>{view.description}</p>}
      </header>
      {(sectionLinks.length > 1 || data.kind === 'list') && <div className="publication-toolbar">
        {sectionLinks.length > 1 && <nav className="publication-sections" aria-label={copy['nav.publications']}>
          {sectionLinks.map(link => <AppLink key={link.href} href={link.href} lang={link.labelLocale}
            aria-current={link.href === base ? listHref === base ? 'page' : 'location' : undefined}><bdi>{link.label}</bdi></AppLink>)}
        </nav>}
        {data.kind === 'list' && <form action={listHref}>
          <label className="publication-search">
            <Search size={16} aria-hidden />
            <span className="sr-only">{copy['content.searchLabel']}</span>
            <input name="q" key={keyword} defaultValue={keyword} placeholder={copy['blog.searchPlaceholder']} maxLength={150} />
          </label>
          <button className="publication-control publication-submit" type="submit">{copy['blog.searchButton']}</button>
          {keyword && <AppLink href={listHref} className="publication-clear">{copy['blog.clearSearch']}</AppLink>}
        </form>}
      </div>}
      {data.kind === 'directory' ? data.sections.length ? <ul className="publication-directory">
        {data.sections.map(category => {
          const icons = { 'book-open': BookOpen, newspaper: Newspaper, megaphone: Megaphone, 'file-text': FileText };
          const CategoryIcon = category.icon && Object.hasOwn(icons, category.icon) ? icons[category.icon as keyof typeof icons] : FolderOpen;
          return <li key={category.id}>
            <AppLink className="publication-category" href={(base === '/' ? '' : base) + '/' + category.id}>
              <span className="publication-category-icon"><CategoryIcon size={21} aria-hidden /></span>
              <div><h2>{category.name}</h2>{category.description && <p>{category.description}</p>}</div>
              <ArrowUpRight size={18} aria-hidden className="rtl:-scale-x-100" />
            </AppLink>
          </li>;
        })}
      </ul> : <Empty title={copy['content.emptyCategories']} /> : data.kind === 'list' ? <>
        {data.items.length ? <ArticleList articles={data.items} locale={locale}
          variant={view.layout} href={item => view.detailPrefix + '/' + encodeURIComponent(fixedLanguage ? item.slug : item.id)} />
          : <Empty title={copy[keyword ? 'content.noResults' : 'content.empty']} />}
        {data.totalPages > 1 && <nav className="publication-pages" aria-label={copy['content.pagination']}>
          {data.page > 1 && <AppLink className="publication-control" href={pageHref(data.page - 1)}><ArrowLeft size={15} aria-hidden className="rtl:rotate-180" />{copy['content.previous']}</AppLink>}
          <span>{data.page} / {data.totalPages}</span>
          {data.page < data.totalPages && <AppLink className="publication-control" href={pageHref(data.page + 1)}>{copy['content.next']}<ArrowRight size={15} aria-hidden className="rtl:rotate-180" /></AppLink>}
        </nav>}
      </> : null}
    </>}
  </div>;
}

function Empty({ title, heading }: { title: string; heading?: boolean }) {
  const Heading = heading ? 'h1' : 'h2';
  return <div className="publication-empty"><FileText size={29} aria-hidden /><Heading>{title}</Heading></div>;
}

export function BlogUnavailable({ copy }: { copy: PublicSiteCopy }) {
  return <div className="site-container publication-shell space-y-4">
    <Empty heading title={copy['content.unavailable']} />
    <a href="" className="publication-control w-fit">{copy['site.retry']}</a>
  </div>;
}
