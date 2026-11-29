'use client';

import { useEffect, useRef, useState } from 'react';
import type { Article } from '@mosaic-base/client-sdk';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { writingDirection } from '@mosaic-base/site-kit';
import { AppLink, ArticleCover, RichTextContent, SiteButton } from '@mosaic-base/site-kit/ui';
import { ArrowLeft, Link2 } from 'lucide-react';
import { ArticlePromotion } from './ArticlePromotion';
import { PublishedDate } from './ArticleList';

export function ArticleContent({ article, language, copy, back }: {
  article: Article;
  language: string;
  copy: PublicSiteCopy;
  back?: { href: string; label: string };
}) {
  const cover = article.coverImages?.[0] || article.coverImage;
  const articleLanguage = article.language || language;
  const content = article.content || '';
  return <article className="publication-detail" lang={articleLanguage}>
    <header className="publication-heading">
      <div className="publication-meta" lang={language}>
        {article.category?.name && <span className="publication-label" dir="auto">{article.category.name}</span>}
        <PublishedDate value={article.publishedAt} locale={language} />
      </div>
      <h1 lang={articleLanguage}><bdi>{article.title}</bdi></h1>
      {article.summary && <p className="publication-dek" lang={articleLanguage}><bdi>{article.summary}</bdi></p>}
    </header>
    {cover && <ArticleCover source={cover} toneKey={article.category?.code || article.id} className="publication-cover" priority />}
    {back && <ShareArticle copy={copy} language={language} />}
    <ArticleReading key={article.id + ':' + articleLanguage} content={content} language={articleLanguage} copy={copy} />
    <div className="publication-reading space-y-6">
      <ArticlePromotion promotion={article.promotion} />
      {back && <AppLink href={back.href} lang={language} className="publication-back mt-6 hover:text-foreground">
        <ArrowLeft size={16} aria-hidden className="rtl:rotate-180" />{back.label}
      </AppLink>}
    </div>
  </article>;
}

function ArticleReading({ content, language, copy }: { content: string; language: string; copy: PublicSiteCopy }) {
  const prose = useRef<HTMLDivElement>(null);
  const [headings, setHeadings] = useState<{ id: string; text: string; nested: boolean }[]>([]);

  useEffect(() => {
    if (!prose.current) return;
    const sections = Array.from(prose.current.querySelectorAll('h2, h3, h4'))
      .filter(heading => heading.textContent?.trim());
    const firstLevel = Math.min(...sections.map(heading => Number(heading.tagName.slice(1))));
    const outline = sections.map((heading, index) => {
      const id = 'article-section-' + (index + 1);
      heading.id = id;
      return { id, text: heading.textContent!.trim(), nested: Number(heading.tagName.slice(1)) > firstLevel };
    });
    setHeadings(outline);
    if (window.location.hash.startsWith('#article-section-')) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
  }, [content]);

  const links = headings.length >= 3 && <ul lang={language}>{headings.map(heading => <li key={heading.id} data-nested={heading.nested}>
    <a href={'#' + heading.id} dir="auto">{heading.text}</a>
  </li>)}</ul>;
  return <div className="publication-reading-layout">
    {links && <details className="publication-outline publication-outline-compact">
      <summary>{copy['content.onThisPage']}</summary>
      {links}
    </details>}
    <div ref={prose} className="publication-prose-column min-w-0" lang={language} dir={writingDirection(language)}>
      <RichTextContent content={content} className="publication-prose" />
    </div>
    {links && <nav className="publication-outline publication-outline-wide" aria-label={copy['content.onThisPage']}>
      <p className="font-semibold">{copy['content.onThisPage']}</p>
      {links}
    </nav>}
  </div>;
}

function ShareArticle({ copy, language }: { copy: PublicSiteCopy; language: string }) {
  const [copied, setCopied] = useState(false);
  const [link, setLink] = useState('');
  async function share() {
    const url = new URL(window.location.pathname, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setLink('');
      setCopied(true);
    } catch {
      setCopied(false);
      setLink(url);
    }
  }
  return <div lang={language} className="publication-share">
    <SiteButton variant="ghost" type="button" onClick={() => void share()} className="h-9 rounded-full"><Link2 aria-hidden />{copy['content.share']}</SiteButton>
    {copied && <span role="status" className="text-sm text-muted-foreground">{copy['content.linkCopied']}</span>}
    {link && <input type="url" dir="ltr" aria-label={copy['content.copyLink']} value={link} readOnly autoFocus
      onFocus={event => event.currentTarget.select()} className="max-w-full rounded-md border border-border p-2 text-sm" />}
  </div>;
}
