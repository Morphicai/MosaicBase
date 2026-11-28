import type { Article } from '@mosaic-base/client-sdk';
import { AppLink, OssImage } from '@mosaic-base/site-kit/ui';
import { ArrowUpRight, BookOpen, FileText, Megaphone, Newspaper } from 'lucide-react';

export function PublishedDate({ value, locale }: { value?: string; locale: string }) {
  const date = value && new Date(value);
  if (!date || Number.isNaN(date.getTime())) return null;
  return <time dateTime={value}>{new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date)}</time>;
}

const categoryIcons = { blog: BookOpen, news: Newspaper, announcements: Megaphone, article: FileText };

export function ArticleCover({ source, section = 'article', priority = false }: { source?: string; section?: keyof typeof categoryIcons; priority?: boolean }) {
  const Icon = categoryIcons[section];
  return <div className="publication-cover" data-section={section}>
    <div className="publication-cover-placeholder" aria-hidden="true"><Icon size={32} strokeWidth={1.4} /></div>
    {source && <OssImage key={source} src={source} alt="" className="publication-cover-image" loading={priority ? 'eager' : 'lazy'}
      decoding="async" fallbackSrc="" />}
  </div>;
}

export function ArticleList({ articles, locale, variant, section, href }: {
  articles: Article[]; locale: string; variant: 'cards' | 'list' | 'compact'; section: keyof typeof categoryIcons;
  href: (item: Article) => string;
}) {
  return <ul className="publication-list" data-layout={variant}>
    {articles.map(item => <li key={item.id} lang={item.language} dir="auto">
      <AppLink href={href(item)} className="publication-item">
        {variant === 'cards' && <ArticleCover section={section} source={item.coverImages?.[0] || item.coverImage} />}
        <div className="publication-item-copy">
          <div className="publication-meta">
            {variant !== 'compact' && item.category?.name && <span className="publication-label">{item.category.name}</span>}
            <PublishedDate value={item.publishedAt} locale={locale} />
          </div>
          <h2>{item.title}</h2>
          {variant !== 'compact' && item.summary && <p>{item.summary}</p>}
        </div>
        <ArrowUpRight className="publication-item-arrow" size={18} aria-hidden />
      </AppLink>
    </li>)}
  </ul>;
}
