import { AppLink } from '@mosaic-base/site-kit/ui';
import { headers } from 'next/headers';
import { Home } from 'lucide-react';
import { localHref, pickServedLanguage } from '@mosaic-base/site-kit';
import { getChromeSite } from '@mosaic-base/site-kit/server';
import { cmsText, resolvePortalText } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';

/**
 * 404 页。访客的语言取自 proxy 写入的 `x-mosaic-locale`；没有语言前缀的路径没有这个头，
 * 此时与页头页脚一致，用站点默认语言（`getChromeSite()` 不指定语言得到的就是默认语言）。
 * "返回首页"带语言前缀；访客撞 404 的语言前缀若未启用，则回到默认语言，不再指回那个未启用的前缀。
 * 站点配置读不到时 `getChromeSite` 返回 null：链接退回 `/`，由 proxy 301 到默认语言。
 */
export default async function NotFound() {
  const locale = (await headers()).get('x-mosaic-locale') || undefined;
  const [site, cms] = await Promise.all([getChromeSite(locale), cmsText(locale ?? 'zh-CN')]);
  const language = pickServedLanguage(locale, site?.enabledLanguages, site?.language);
  const text = resolvePortalText(cms, uiText(language ?? locale));
  const home = language ? localHref('/', language) : '/';

  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <div className="max-w-lg w-full text-center">
        {/* 404 Number */}
        <h1 className="text-8xl font-bold text-neutral-900 dark:text-white mb-4">
          404
        </h1>

        {/* Title */}
        <h2 className="text-2xl font-semibold text-neutral-700 dark:text-neutral-300 mb-3">
          {text.notFoundTitle}
        </h2>

        {/* Description */}
        <p className="text-neutral-500 dark:text-neutral-400 mb-8">
          {text.notFoundDescription}
        </p>

        {/* Back to Home Button */}
        <AppLink
          href={home}
          className="inline-flex items-center gap-2 px-6 py-3 bg-neutral-900 hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-neutral-900 rounded-lg transition-colors"
        >
          <Home className="w-4 h-4" />
          {text.backToHome}
        </AppLink>
      </div>
    </div>
  );
}

