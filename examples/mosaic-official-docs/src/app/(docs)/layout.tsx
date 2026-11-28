import { headers } from 'next/headers';
import { getChromeSite, fetchZoneNav } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import LayoutClient from './LayoutClient';

/**
 * 文档路由的铬(有页头、无页脚——文档壳自带页内导航),与拆分前 docs zone 一致。
 * 全局导航 = 注册数据驱动(随业务启停联动);目录不可用时降级为空导航,不阻断渲染。
 */
export default async function DocsGroupLayout({ children }: { children: React.ReactNode }) {
  const locale = (await headers()).get('x-mosaic-locale') || undefined;
  const site = await getChromeSite(locale);
  const nav = process.env.MOSAIC_ZONE_CONTENT_PROFILE === 'docs'
    ? [{ href: '/docs', label: uiText(locale).navDocs }]
    : await fetchZoneNav(uiText(locale)).catch(() => []);
  return (
    <LayoutClient site={site} nav={nav}>
      {children}
    </LayoutClient>
  );
}
