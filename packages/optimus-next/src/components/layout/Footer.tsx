import Link from 'next/link';
import type { ResolvedSiteConfig } from '@optimus/site-contract';
import { Logo } from '../Logo';
import { localHref } from '../../lib/locale';

/**
 * 页脚：站点名、说明文字与链接都取自站点配置（由根布局取得并传入）。
 * 配置读不到（`site` 为 null）时整个页脚不渲染——不写死文案顶替。
 *
 * 以前这里写死了四栏链接、社交图标（链接全是 `#`）以及 /privacy、/terms（页面并不存在）。
 * 这些没有配置来源，也不是真实可用的入口，所以不再保留；运营者要放什么链接，
 * 在站点配置的页脚链接里写。
 */
export default function Footer({ site }: { site: ResolvedSiteConfig | null }) {
  if (!site) return null;
  const year = new Date().getFullYear();

  return (
    <footer className="bg-[#161616] text-gray-300">
      <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12 py-12">
        <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
          <div className="max-w-md">
            <Link href={localHref('/', site.language)} className="flex items-center space-x-3 mb-4">
              {site.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- 站点配置给的是任意已登记媒体的地址
                <img src={site.logoUrl} alt="" width={32} height={32} className="h-8 w-8 object-contain" />
              ) : (
                <Logo size={32} />
              )}
              <span className="text-xl font-bold text-white">{site.name}</span>
            </Link>
            {site.footer.text && <p className="text-sm text-gray-400 leading-relaxed">{site.footer.text}</p>}
          </div>

          {site.footer.links.length > 0 && (
            <nav aria-label={site.name}>
              <ul className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
                {site.footer.links.map((link) => (
                  <li key={`${link.href}|${link.label}`}>
                    <Link href={localHref(link.href, site.language)} className="hover:text-white transition-colors">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>

        <div className="mt-10 pt-6 border-t border-gray-800 text-sm text-gray-500">
          <p>
            © {year} {site.name}
          </p>
        </div>
      </div>
    </footer>
  );
}
