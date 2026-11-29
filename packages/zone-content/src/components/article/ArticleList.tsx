import type { Article } from '@mosaic-base/client-sdk';
import { AppLink, ArticleCover } from '@mosaic-base/site-kit/ui';
import { ArrowUpRight } from 'lucide-react';

export function PublishedDate({ value, locale }: { value?: string; locale: string }) {
  const date = value && new Date(value);
  if (!date || Number.isNaN(date.getTime())) return null;
  return <time dateTime={value}>{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date)}</time>;
}

export function ArticleList({ articles, locale, variant, href }: {
  articles: Article[]; locale: string; variant: 'cards' | 'list' | 'compact';
  href: (item: Article) => string;
}) {
  return <ul className="publication-list" data-layout={variant}>
    {articles.map(item => {
      const cover = item.coverImages?.[0] || item.coverImage;
      return <li key={item.id} lang={item.language}>
      <AppLink href={href(item)} className="publication-item">
        {variant === 'cards' && <ArticleCover source={cover} toneKey={item.category?.code || item.id} className="publication-cover" />}
        <div className="publication-item-copy">
          <div className="publication-meta">
            {variant !== 'compact' && item.category?.name && <bdi className="publication-label">{item.category.name}</bdi>}
            <PublishedDate value={item.publishedAt} locale={locale} />
          </div>
          <h2><bdi>{item.title}</bdi></h2>
          {variant !== 'compact' && item.summary && <p><bdi>{item.summary}</bdi></p>}
        </div>
        <ArrowUpRight className="publication-item-arrow rtl:-scale-x-100" size={18} aria-hidden />
      </AppLink>
    </li>;
    })}
  </ul>;
}
