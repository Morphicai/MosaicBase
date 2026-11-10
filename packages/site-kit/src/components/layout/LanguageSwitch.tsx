'use client';

// 语言切换链接整页加载:跨语言 = 跨文档边界(共享铬由根布局按请求头本地化,软导航
// 不重渲根布局,铬会停在旧语言),AppLink 的跨语言规则会把它退回原生 <a>。
import { usePathname } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import AppLink from '../AppLink';
import { alternatesForPath, getAlternates, subscribeAlternates, switchLinks } from '../../lib/language-alternates';
import { languageFromPathname, nativeLanguageName as nativeName } from '../../lib/locale';

/**
 * 语言切换：只列站点启用的语言，只出现在带语言前缀的页面上。
 * 没有语言前缀的页面（文档、个人中心……）没有译文可切，没有启用多于一种语言时也没有可切的。
 *
 * 文章详情页会登记各语言译文的 slug（`LanguageAlternates`）：此时每个语言链到它自己的译文，
 * 没有已发布译文的语言不显示；一个可切的语言都没有时整个切换不显示。没有登记的页面
 * （首页、列表，以及水合前的文章页）保持"去另一语言的同一页/列表"。
 */
export default function LanguageSwitch({
  languages,
  label,
  className = '',
  onNavigate,
}: {
  languages: string[];
  label: string;
  className?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname() ?? '';
  // 服务端与水合时恒为 null，水合后才可能读到文章页登记的译文。
  const registration = useSyncExternalStore(subscribeAlternates, getAlternates, () => null);
  const slugs = alternatesForPath(registration, pathname);
  const current = languageFromPathname(pathname);
  const links = switchLinks(pathname, languages, slugs);
  if (!current || !links) return null;

  return (
    <nav aria-label={label} className={`flex items-center gap-3 text-sm ${className}`}>
      {links.map(({ code, href }) =>
        href === null ? (
          <span key={code} lang={code} aria-current="true" className="font-semibold text-black dark:text-white">
            {nativeName(code)}
          </span>
        ) : (
          <AppLink
            key={code}
            href={href}
            hrefLang={code}
            lang={code}
            onClick={onNavigate}
            className="text-slate-600 dark:text-slate-400 hover:text-black dark:hover:text-white transition-colors"
          >
            {nativeName(code)}
          </AppLink>
        ),
      )}
    </nav>
  );
}
