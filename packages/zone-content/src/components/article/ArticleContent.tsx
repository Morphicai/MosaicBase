/**
 * ArticleContent - 文章内容组件
 * 用于渲染文章详情页的内容
 */

'use client';

import { ArticlePromotion } from './ArticlePromotion';
import Link from 'next/link';
import type { Article } from '@mosaic-base/client-sdk';
import { OssImage, RichTextContent } from '@mosaic-base/site-kit/ui';
import { localHref } from '@mosaic-base/site-kit';
import { uiText } from '@mosaic-base/site-kit';

export interface ArticleContentProps {
  article: Article;
  showMeta?: boolean;
  showTags?: boolean;
  className?: string;
  /** 当前页面语言：站内链接据此加前缀，日期与固定标签按它格式化；不传则保持无前缀链接、中文日期与英文标签。 */
  language?: string;
}

export function ArticleContent({
  article,
  showMeta = true,
  showTags = true,
  className = '',
  language,
}: ArticleContentProps) {
  const text = uiText(language);
  const to = (path: string) => (language ? localHref(path, language) : path);
  const formatDate = (dateString?: string) => {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toLocaleDateString(language ?? 'zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // 获取封面图片（优先使用 coverImages 数组的第一张，兼容 coverImage 单个字段）
  const coverImageUrl = article.coverImages?.[0] || article.coverImage;

  return (
    <article className={`max-w-4xl mx-auto ${className}`}>
      {/* 标题区 */}
      <header className="mb-8">
        {/* 分类 */}
        {article.category && (
          <Link
            href={to(`/blog?category=${article.category.code}`)}
            className="inline-block text-sm font-medium text-primary-600 hover:text-primary-700 mb-4"
          >
            {article.category.name}
          </Link>
        )}

        {/* 标题 */}
        <h1 className="text-4xl lg:text-5xl font-bold text-foreground mb-4 leading-tight">
          {article.title}
        </h1>

        {/* 摘要 */}
        {article.summary && (
          <p className="text-xl text-muted-foreground mb-6 leading-relaxed">
            {article.summary}
          </p>
        )}

        {/* 元信息 */}
        {showMeta && (
          <div className="flex flex-wrap items-center gap-6 text-muted-foreground pt-6 border-t border-border">
            {/* 作者 */}
            {article.author && (
              <div className="flex items-center gap-3">
                {article.author.avatar && (
                  <OssImage
                    src={article.author.avatar}
                    alt={article.author.name}
                    className="w-10 h-10 rounded-full"
                    fallbackSrc="/default-avatar.png"
                  />
                )}
                <div>
                  <div className="text-sm text-muted-foreground">{text.author}</div>
                  <div className="font-medium text-foreground">{article.author.name}</div>
                </div>
              </div>
            )}

            {/* 发布时间 */}
            {article.publishedAt && (
              <div>
                <div className="text-sm text-muted-foreground">{text.published}</div>
                <time dateTime={article.publishedAt} className="font-medium text-foreground">
                  {formatDate(article.publishedAt)}
                </time>
              </div>
            )}

            {/* 浏览量 */}
            {article.viewCount !== undefined && (
              <div>
                <div className="text-sm text-muted-foreground">{text.views}</div>
                <div className="font-medium text-foreground">{article.viewCount}</div>
              </div>
            )}
          </div>
        )}
      </header>

      {/* 封面图 */}
      {coverImageUrl && (
        <div className="relative w-full aspect-video mb-8 rounded-lg overflow-hidden">
          <OssImage
            src={coverImageUrl}
            alt={article.title}
            className="w-full h-full"
            // OssImage 的 className 落在外层 div，<img> 自己要拿 style 才能铺满并裁剪
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            showLoading={true}
            fallbackSrc="/placeholder-article.jpg"
          />
        </div>
      )}

      {/* 文章内容 */}
      <RichTextContent
        content={article.content || ''}
        className="max-w-none"
        transformAllUrls={true}
      />

      <ArticlePromotion promotion={article.promotion} />

      {/* 标签 */}
      {showTags && article.tags && article.tags.length > 0 && (
        <div className="mt-12 pt-8 border-t border-border">
          <h3 className="text-sm font-medium text-muted-foreground mb-4">{text.tags}</h3>
          <div className="flex flex-wrap gap-2">
            {article.tags.map(tag => (
              <Link
                key={tag}
                href={to(`/blog?tag=${tag}`)}
                className="px-4 py-2 bg-muted hover:bg-muted/80 rounded-full text-muted-foreground text-sm transition-colors"
              >
                #{tag}
              </Link>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

