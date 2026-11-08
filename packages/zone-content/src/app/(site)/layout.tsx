import { headers } from 'next/headers';
import { getChromeSite, fetchZoneNav } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import LayoutClient from './LayoutClient';

/**
 * 内容与演示路由的铬(页头 + 页脚):blog/preview/演示页共用,与拆分前博客 zone 同构。
 * docs 路由在 `(docs)` 组用无页脚的铬;activity 是独立落地页,不挂站铬。
 * 全局导航 = 注册数据驱动(随业务启停联动);目录不可用时降级为空导航,不阻断渲染。
 */
export default async function SiteGroupLayout({ children }: { children: React.ReactNode }) {
  const locale = (await headers()).get('x-mosaic-locale') || undefined;
  const site = await getChromeSite(locale);
  const nav = await fetchZoneNav(uiText(locale)).catch(() => []);
  return (
    <LayoutClient site={site} nav={nav}>
      {children}
    </LayoutClient>
  );
}
