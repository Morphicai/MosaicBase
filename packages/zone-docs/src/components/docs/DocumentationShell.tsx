'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { BookOpen, Menu, Search, X } from 'lucide-react';
import { Button } from '@mosaic-base/site-kit/ui';
import { documents, documentForPath, groups, docHref, docLocale, searchDocuments } from './content';

export function DocumentationShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/docs';
  const locale = docLocale(useSearchParams().get('locale'));
  const zh = locale === 'zh-CN';
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [query, setQuery] = useState('');
  const document = documentForPath(pathname);
  const results = searchDocuments(query, locale);
  useEffect(() => { window.document.documentElement.lang = locale; }, [locale]);
  useEffect(() => { setNavigationOpen(false); setQuery(''); }, [pathname, locale]);
  return <div className="mx-auto grid w-full max-w-[1440px] min-w-0 gap-x-10 px-5 sm:px-8 md:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_190px] xl:px-12">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-4 md:hidden">
      <Button variant="outline" size="sm" aria-expanded={navigationOpen} aria-controls="docs-navigation" onClick={() => setNavigationOpen(value => !value)} leftIcon={navigationOpen ? <X className="size-4" /> : <Menu className="size-4" />}>{zh ? '文档导航' : 'Documentation menu'}</Button>
      <span className="text-xs text-muted-foreground">Mosaic Base</span>
    </div>
    <aside id="docs-navigation" className={`${navigationOpen ? 'block' : 'hidden'} min-w-0 border-b border-border py-6 md:sticky md:top-20 md:block md:max-h-[calc(100vh-5rem)] md:overflow-y-auto md:border-b-0 md:py-10`}>
      <div className="mb-7 flex items-center gap-2 text-sm font-semibold"><BookOpen className="size-4" />{zh ? '开发者文档' : 'Documentation'}</div>
      <nav aria-label={zh ? '文档语言' : 'Documentation language'} className="mb-6 flex gap-2 text-xs">
        {(['zh-CN', 'en-US'] as const).map(language => <Link key={language} href={docHref(pathname, language)} hrefLang={language} lang={language} aria-current={language === locale ? 'true' : undefined} className={`rounded-md border border-border px-3 py-2 ${language === locale ? 'bg-muted font-semibold' : 'text-muted-foreground hover:text-foreground'}`}>{language === 'zh-CN' ? '中文' : 'English'}</Link>)}
      </nav>
      <label htmlFor="docs-search" className="mb-2 block text-xs font-medium">{zh ? '搜索文档' : 'Search documentation'}</label>
      <div className="relative mb-3"><Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" /><input id="docs-search" type="search" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setQuery(''); }} placeholder={zh ? 'SDK、部署、词条…' : 'SDK, deployment, translations…'} className="h-10 w-full min-w-0 rounded-md border border-border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" /></div>
      {query.trim() && <section aria-label={zh ? '搜索结果' : 'Search results'} aria-live="polite" className="mb-8 space-y-2">
        <p className="text-xs text-muted-foreground">{results.length ? (zh ? `${results.length} 个匹配章节` : `${results.length} matching sections`) : (zh ? '未找到对应内容。' : 'No matching content.')}</p>
        {results.map(({ document, section, excerpt }) => <Link key={`${document.id}/${section.id}`} href={docHref(`${document.path}#${section.id}`, locale)} onClick={() => setNavigationOpen(false)} className="block rounded-md border border-border p-3 hover:bg-muted/50"><span className="block text-xs font-medium">{document.title[locale]} / {section.title[locale]}</span><span className="mt-1 block text-xs leading-5 text-muted-foreground">{excerpt}</span></Link>)}
      </section>}
      <nav aria-label={zh ? '文档目录' : 'Documentation navigation'} className="space-y-7">
        {Object.entries(groups).map(([group, label]) => <div key={group}><p className="mb-2 text-xs font-semibold text-muted-foreground">{label[locale]}</p><ul className="space-y-1">{documents.filter(item => item.group === group).map(item => <li key={item.id}><Link href={docHref(item.path, locale)} aria-current={pathname === item.path ? 'page' : undefined} onClick={() => setNavigationOpen(false)} className={`block rounded-md px-3 py-2 text-sm leading-5 ${pathname === item.path ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'}`}>{item.title[locale]}</Link></li>)}</ul></div>)}
      </nav>
    </aside>
    <div className="w-full min-w-0 max-w-[800px]">{children}</div>
    <aside className="hidden py-12 xl:block"><nav aria-label={zh ? '本页目录' : 'On this page'} className="sticky top-32 space-y-3"><p className="mb-4 text-xs font-semibold">{zh ? '本页目录' : 'On this page'}</p>{document?.sections.map(section => <Link key={section.id} href={`#${section.id}`} className="block text-xs leading-5 text-muted-foreground hover:text-foreground">{section.title[locale]}</Link>)}</nav></aside>
  </div>;
}
