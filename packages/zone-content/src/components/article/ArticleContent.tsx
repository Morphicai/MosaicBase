import type { Article } from '@mosaic-base/client-sdk';
import { AppLink, RichTextContent } from '@mosaic-base/site-kit/ui';
import { ArrowLeft } from 'lucide-react';
import { ArticlePromotion } from './ArticlePromotion';
import { ArticleCover, PublishedDate } from './ArticleList';

export function ArticleContent({ article, language, back }: { article: Article; language: string; back?: { href: string; label: string } }) {
  const cover = article.coverImages?.[0] || article.coverImage;
  return <article className="publication-detail" lang={article.language || language} dir="auto">
    <header className="publication-reading">
      {back && <AppLink href={back.href} className="publication-back"><ArrowLeft size={16} aria-hidden />{back.label}</AppLink>}
      <div className="publication-meta">
        {article.category?.name && <span className="publication-label">{article.category.name}</span>}
        <PublishedDate value={article.publishedAt} locale={language} />
      </div>
      <h1>{article.title}</h1>
      {article.summary && <p className="publication-dek">{article.summary}</p>}
    </header>
    {cover && <ArticleCover source={cover} priority />}
    <div className="publication-reading">
      <RichTextContent content={article.content || ''} className="publication-prose" />
      <ArticlePromotion promotion={article.promotion} />
    </div>
  </article>;
}
