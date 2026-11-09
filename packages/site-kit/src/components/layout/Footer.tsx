// 站点头尾的链接经 AppLink 分流(multi-zone 惯例):同应用目标走 next/link 软导航,跨应用目标整页加载。
import type { ResolvedSiteConfig } from '@mosaic-base/site-contract';
import { Logo } from '../Logo';
import AppLink from '../AppLink';
import { localHref } from '../../lib/locale';

/**
 * 页脚：站点名来自站点配置；文案与链接是静态的——这些内容归站点内容层（动态/字典），
 * 不混在 `SiteConfig` 里。`site` 为 null 表示配置读不到，就不渲染页脚。
 */
export default function Footer({ site, language }: { site: ResolvedSiteConfig | null; language: string | undefined }) {
  if (!site) return null;
  const year = new Date().getFullYear();

  return (
    <footer
      className="bg-[#161616] text-gray-300"
      /* 跨文档 View Transitions:页脚按命名元素做形变,整页切换时保持站脚连贯。 */
      style={{ viewTransitionName: 'site-footer' }}
    >
      <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12 py-12">
        <AppLink href={localHref('/', language ?? site.language)} className="mb-6 flex items-center space-x-3">
          {site.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- 站点配置给的是任意已登记媒体的地址
            <img src={site.logoUrl} alt="" width={32} height={32} className="h-8 w-8 object-contain" />
          ) : (
            <Logo size={32} />
          )}
          <span className="text-xl font-bold text-white">{site.name}</span>
        </AppLink>
        <div className="mt-10 border-t border-gray-800 pt-6 text-sm text-gray-500">
          <p>© {year} {site.name}</p>
        </div>
      </div>
    </footer>
  );
}
