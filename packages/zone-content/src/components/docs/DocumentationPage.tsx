import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { documents, docHref, docLocale, type DocLocale, type DocSection } from './content';
import { examples } from './examples';
import { cmsText, resolvePortalText } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { withPublicSdk } from '@mosaic-base/site-kit/server';
import { articlePath, localHref } from '@mosaic-base/site-kit';
import { I18nClientDemo } from '@/app/(docs)/docs/sdk/i18n/i18n-client-demo';

export type DocPageProps = { searchParams: Promise<{ locale?: string }> };
export function docMetadata(id: string) {
  return async ({ searchParams }: DocPageProps): Promise<Metadata> => {
    const locale = docLocale((await searchParams).locale);
    const document = documents.find(item => item.id === id);
    return document ? { title: document.title[locale], description: document.summary[locale] } : {};
  };
}

async function LiveExample({ section, locale }: { section: DocSection; locale: DocLocale }) {
  const zh = locale === 'zh-CN';
  if (section.live === 'i18n-client') return <I18nClientDemo initialLocale={locale} />;
  if (section.live === 'i18n-server') {
    const copy = resolvePortalText(await cmsText(locale), uiText(locale));
    return <><p data-testid="sdk-i18n-value" className="rounded-lg border border-border bg-muted/40 p-4">{copy.searchPlaceholder}</p><Link className="underline underline-offset-4" href={`/${locale}/blog`}>{zh ? '打开博客查看效果' : 'See it in the blog'}</Link></>;
  }
  if (section.live !== 'articles') return null;
  try {
    const result = await withPublicSdk('content.articles', sdk => sdk.list({ language: locale, page: 1, pageSize: 5 }));
    return <ul data-testid="sdk-article-results" className="divide-y divide-border rounded-lg border border-border">
      {result.items.length ? result.items.map(article => <li key={article.id} className="space-y-2 p-4">
        <Link href={localHref(articlePath(article.slug), locale)} className="font-medium underline underline-offset-4">{article.title}</Link>
        <p className="text-xs text-muted-foreground">{article.status} · {article.language}</p><p className="text-sm text-muted-foreground">{article.summary}</p>
      </li>) : <li className="p-4">{zh ? '该语言暂无已发布文章。' : 'No published articles in this language.'}</li>}
    </ul>;
  } catch {
    return <p role="alert" className="rounded-lg border border-border p-4">{zh ? '内容服务暂不可用，请刷新重试。' : 'The content service is unavailable. Reload to try again.'}</p>;
  }
}

export async function DocumentationPage({ id, searchParams }: DocPageProps & { id: string }) {
  const locale = docLocale((await searchParams).locale);
  const document = documents.find(item => item.id === id);
  if (!document) notFound();
  const position = documents.indexOf(document);
  return <article data-testid="documentation-article" data-document={id} lang={locale} className="min-w-0 space-y-10 py-8 md:py-12">
    <header className="space-y-4 border-b border-border pb-8">
      <Link href={docHref('/docs', locale)} className="text-sm text-muted-foreground hover:text-foreground">Mosaic Base / {locale === 'zh-CN' ? '开发者文档' : 'Documentation'}</Link>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{document.title[locale]}</h1>
      <p className="max-w-prose text-base leading-7 text-muted-foreground">{document.summary[locale]}</p>
    </header>
    {document.sections.map(section => <section key={section.id} id={section.id} className="scroll-mt-28 space-y-5">
      <h2 className="text-xl font-semibold tracking-tight sm:text-2xl"><a href={`#${section.id}`} className="hover:underline hover:underline-offset-4">{section.title[locale]}</a></h2>
      {section.paragraphs?.map((copy, index) => <p key={index} className="break-words text-[15px] leading-7 text-muted-foreground">{copy[locale]}</p>)}
      {section.items && <ul className="list-disc space-y-3 pl-5 text-[15px] leading-7 text-muted-foreground">{section.items.map((copy, index) => <li key={index} className="break-words">{copy[locale]}</li>)}</ul>}
      {(section.example || section.command) && <div className="min-w-0 overflow-hidden rounded-lg border border-border">
        <div className="border-b border-white/10 bg-slate-950 px-4 py-2 text-xs font-medium text-slate-400">{section.command ? 'Terminal' : section.example === 'authUi' ? 'TypeScript / React' : 'TypeScript'}</div>
        <pre tabIndex={0} aria-label={locale === 'zh-CN' ? '代码示例' : 'Code example'} className="max-w-full overflow-x-auto bg-slate-950 p-4 text-[13px] leading-6 text-slate-100"><code>{section.example ? examples[section.example] : section.command}</code></pre>
      </div>}
      {section.live && <LiveExample section={section} locale={locale} />}
      {section.links && <ul className="flex flex-wrap gap-x-6 gap-y-3 text-sm">{section.links.map(link => <li key={link.href}><Link href={docHref(link.href, locale)} className="font-medium underline underline-offset-4">{link.label[locale]} →</Link></li>)}</ul>}
    </section>)}
    <nav aria-label={locale === 'zh-CN' ? '前后文档' : 'Previous and next documents'} className="grid gap-3 border-t border-border pt-8 sm:grid-cols-2">
      {[documents[position - 1], documents[position + 1]].map((adjacent, index) => adjacent && <Link key={adjacent.id} href={docHref(adjacent.path, locale)} className="rounded-lg border border-border p-4 transition-colors hover:bg-muted/50">
        <span className="mb-2 block text-xs text-muted-foreground">{index === 0 ? (locale === 'zh-CN' ? '上一篇' : 'Previous') : (locale === 'zh-CN' ? '下一篇' : 'Next')}</span><span className="text-sm font-medium">{adjacent.title[locale]}</span>
      </Link>)}
    </nav>
  </article>;
}
