'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { languageFromPathname } from '../../lib/locale';

/**
 * 软导航时让 `<html lang>` 跟着 URL 走。
 *
 * 根布局在服务端按 `x-optimus-locale` 写出首屏的 `lang`，但根布局在客户端导航时不会重新渲染：
 * 在语言前缀页面之间切换（例如从 `/zh-CN/blog` 点到 `/en-US/blog`）后，`lang` 会停在旧值，
 * 读屏软件会按错误的语言朗读。这里监听路径变化，把它改成 URL 里的语言。
 * 路径不带语言（离开内容页面）时不动——那些页面的 `lang` 由首屏渲染决定。
 */
export default function HtmlLangSync() {
  const pathname = usePathname();
  useEffect(() => {
    const language = languageFromPathname(pathname ?? '');
    if (language && document.documentElement.lang !== language) {
      document.documentElement.lang = language;
    }
  }, [pathname]);
  return null;
}
