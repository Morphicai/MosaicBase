'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { languageFromPathname, nativeLanguageName as nativeName, switchLanguageHref } from '../../lib/locale';

/**
 * 语言切换：只列站点启用的语言，只出现在带语言前缀的页面上。
 * 没有语言前缀的页面（文档、个人中心……）没有译文可切，没有启用多于一种语言时也没有可切的。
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
  const current = languageFromPathname(pathname);
  if (!current || languages.length < 2) return null;

  return (
    <nav aria-label={label} className={`flex items-center gap-3 text-sm ${className}`}>
      {languages.map((code) => {
        const href = switchLanguageHref(pathname, code);
        if (!href) return null;
        const isCurrent = code === current;
        return isCurrent ? (
          <span key={code} lang={code} aria-current="true" className="font-semibold text-black dark:text-white">
            {nativeName(code)}
          </span>
        ) : (
          <Link
            key={code}
            href={href}
            hrefLang={code}
            lang={code}
            onClick={onNavigate}
            className="text-slate-600 dark:text-slate-400 hover:text-black dark:hover:text-white transition-colors"
          >
            {nativeName(code)}
          </Link>
        );
      })}
    </nav>
  );
}
