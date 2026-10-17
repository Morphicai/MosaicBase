import type { UiText } from './ui-text';

/**
 * 页头的主导航：固定四项，不由站点配置驱动。
 *
 * 这是产品决定（官网页头不做成可配置）：Products / Use Cases / Docs 是本站自带的模板页，
 * Blog 是 CMS 内容。读不到站点配置时页头也照常显示它们——导航不依赖 CMS 在线。
 * 链接是否带语言前缀由 `localHref` 决定（只有 /blog 这类内容路径会带）。
 */
export function primaryNav(text: UiText): { href: string; label: string }[] {
  return [
    { href: '/products', label: text.navProducts },
    { href: '/use-cases', label: text.navUseCases },
    { href: '/blog', label: text.blog },
    { href: '/docs', label: text.navDocs },
  ];
}
