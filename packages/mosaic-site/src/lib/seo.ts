import type { Metadata } from 'next';
import type { ResolvedSiteConfig } from '@mosaic-base/site-contract';
import { localHref } from './locale';

/**
 * 页面元信息（标题、描述、canonical、hreflang、Open Graph）。
 *
 * 全部从站点配置与文章数据推出，这里不写死任何站点名或文案。两处约定：
 *
 * - **canonical 以 URL 里的语言为准**，不是 `site.language`。某语言已启用但没有文案时，
 *   站点配置会回退成默认语言（`copyMissing`），页面却仍在 `/ja-JP/…` 下——canonical 若跟着
 *   回退的语言走，就会把 /ja-JP 声明成 /zh-CN 的重复页。这种回退页同时标 `noindex`，
 *   不让一份冒充的文案以错误的语言进索引（design D4）。
 * - **hreflang 只声明调用方给出的语言。** 调用方只给确实已发布的译文；这里不替它补全。
 *   `x-default` 同理：只在给出的语言里**有默认语言**时才声明，指向默认语言那一份；
 *   没有就不声明，不替它指向一份并不存在的页面。
 *
 * 路径一律是**无语言前缀**的内容路径（`/`、`/blog`、`/blog/{slug}`），前缀由这里按语言加上。
 * 输出里的 URL 是相对的，由根布局的 `metadataBase`（站点公开地址）解析成绝对地址。
 */

/** `en-US` → `en_US`，Open Graph 的写法。 */
export function ogLocale(language: string): string {
  return language.replace('-', '_');
}

/** 站点级默认值：根布局用，所有页面继承；页面自己的 `buildPageMetadata` 会整体覆盖其中的同名键。 */
export function buildRootMetadata(site: ResolvedSiteConfig | null): Metadata {
  const statics: Metadata = {
    formatDetection: { email: false, address: false, telephone: false },
    icons: {
      icon: [
        { url: '/favicon.svg', type: 'image/svg+xml' },
        { url: '/favicon.png', type: 'image/png' },
        { url: '/favicon.ico', sizes: 'any' },
      ],
      apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
      shortcut: '/favicon.png',
    },
    manifest: '/manifest.webmanifest',
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-video-preview': -1,
        'max-image-preview': 'large',
        'max-snippet': -1,
      },
    },
  };

  // 配置读不到：不写站点名、标题、描述和基准地址——没有数据就是没有。
  if (!site) return statics;

  const title = site.seo.title || site.name;
  const description = site.seo.description || site.description;
  const image = site.seo.imageUrl;

  return {
    ...statics,
    ...(site.logoUrl ? { icons: { icon: [{ url: site.logoUrl }], apple: [{ url: site.logoUrl }], shortcut: site.logoUrl } } : {}),
    metadataBase: new URL(site.publicUrl),
    title: { default: title, template: `%s | ${site.name}` },
    description,
    openGraph: {
      type: 'website',
      siteName: site.name,
      locale: ogLocale(site.language),
      title,
      description,
      ...(image ? { images: [{ url: image }] } : {}),
    },
    twitter: {
      card: image ? 'summary_large_image' : 'summary',
      title,
      description,
      ...(image ? { images: [image] } : {}),
    },
  };
}

export interface PageMetadataInput {
  site: ResolvedSiteConfig;
  /** 页面 URL 里的语言。 */
  locale: string;
  /** 无语言前缀的内容路径，可带查询串，如 `/blog?page=2`。 */
  path: string;
  /** 要声明 hreflang 的语言（含当前页自己）及各自的无前缀路径。空数组表示不声明。 */
  languages: { language: string; path: string }[];
  /** 站点默认语言：`languages` 里有它时，`x-default` 指向它；没有就不声明 `x-default`。 */
  defaultLanguage?: string;
  /** 页面自己的标题；不给则用根布局的默认标题。 */
  title?: string;
  description?: string;
  image?: string;
  type?: 'website' | 'article';
  /** 搜索结果之类的页面：能被访问，但不进索引。 */
  noindex?: boolean;
}

export function buildPageMetadata({
  site,
  locale,
  path,
  languages,
  defaultLanguage,
  title,
  description,
  image,
  type = 'website',
  noindex = false,
}: PageMetadataInput): Metadata {
  const canonical = localHref(path, locale);
  const text = description || site.seo.description || site.description;
  const socialImage = image || site.seo.imageUrl;
  const ogTitle = title || site.seo.title || site.name;
  const fallbackEntry = defaultLanguage ? languages.find((entry) => entry.language === defaultLanguage) : undefined;
  const alternateLocale = languages.map((entry) => entry.language).filter((language) => language !== locale);

  return {
    ...(title ? { title } : {}),
    description: text,
    alternates: {
      canonical,
      ...(languages.length > 0
        ? {
            languages: {
              ...Object.fromEntries(languages.map((entry) => [entry.language, localHref(entry.path, entry.language)])),
              ...(fallbackEntry ? { 'x-default': localHref(fallbackEntry.path, fallbackEntry.language) } : {}),
            },
          }
        : {}),
    },
    openGraph: {
      type,
      url: canonical,
      siteName: site.name,
      locale: ogLocale(locale),
      ...(alternateLocale.length > 0 ? { alternateLocale: alternateLocale.map(ogLocale) } : {}),
      title: ogTitle,
      description: text,
      ...(socialImage ? { images: [{ url: socialImage }] } : {}),
    },
    twitter: {
      card: socialImage ? 'summary_large_image' : 'summary',
      title: ogTitle,
      description: text,
      ...(socialImage ? { images: [socialImage] } : {}),
    },
    // 回退文案的页面、搜索结果页不进索引（见文件头注释）。
    ...(site.copyMissing || noindex ? { robots: { index: false, follow: true } } : {}),
  };
}
