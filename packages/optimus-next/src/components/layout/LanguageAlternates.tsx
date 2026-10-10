'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { registerAlternates } from '../../lib/language-alternates';

/**
 * 文章页渲染它，把"这篇文章在各语言下的 slug"登记给页头的语言切换（见 `lib/language-alternates.ts`）。
 * 自己不渲染任何东西；卸载或换页时撤销登记。
 *
 * 依赖用序列化后的字符串：服务端每次给的 `translations` 都是新数组，直接放进依赖会让 effect
 * 无谓地反复登记/撤销。
 */
export default function LanguageAlternates({
  current,
  slug,
  translations,
}: {
  /** 当前页面语言。 */
  current: string;
  /** 当前语言下这篇文章的 slug。 */
  slug: string;
  /** 后端给出的已发布译文，各自带自己的 slug。 */
  translations: { language: string; slug: string }[];
}) {
  const pathname = usePathname() ?? '';
  const key = JSON.stringify([current, slug, translations.map((t) => [t.language, t.slug])]);

  useEffect(() => {
    const [language, ownSlug, pairs] = JSON.parse(key) as [string, string, [string, string][]];
    return registerAlternates(pathname, { ...Object.fromEntries(pairs), [language]: ownSlug });
  }, [pathname, key]);

  return null;
}
