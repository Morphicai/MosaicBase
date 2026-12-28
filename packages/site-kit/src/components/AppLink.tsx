'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, type ReactNode } from 'react';
import type { AnchorHTMLAttributes } from 'react';
import { isAppLocal } from '../lib/app-link';

/**
 * 站内链接的统一出口:按"应用边界"分流(multi-zone 惯例)。
 *
 * 页面命名空间 = 独立 Next 应用(c-end-page-namespace)。同应用内 next/link 走客户端
 * 软导航(预取、无刷新——即 Next.js 原生体验);跨应用的 next/link 无法提交(RSC payload
 * 拉回但页面不换、点击毫无反应),这类目标退回原生 <a> 整页加载——multi-zone 下
 * 跨应用跳转本就是硬导航,Next 官方文档亦建议跨 zone 链接直接用 <a>。
 */

/** 本应用服务的命名空间根('' = 站点首页)。由应用根布局声明,供跨命名空间的同应用链接分流。 */
const AppRootsContext = createContext<readonly string[] | null>([]);

/**
 * 声明"本应用服务哪些命名空间根"。不声明也能工作:此时只有与当前页同根的链接
 * (语言切换、译文、同栏目的下一层)走软导航,其余整页加载——安全降级。
 * 清单只写本应用确实服务的根:漏报退回整页加载;错报会把跨应用链接变回死点击。
 * 域名映射页传 null，由每次文档请求的 Gateway 裁决确定应用归属。
 */
export function AppRootsProvider({ roots, children }: { roots: readonly string[] | null; children: ReactNode }) {
  return <AppRootsContext.Provider value={roots}>{children}</AppRootsContext.Provider>;
}

export type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string;
  /** 仅同应用软导航生效(交给 next/link 的预取策略)。 */
  prefetch?: boolean;
};

export function AppLink({ href, prefetch, children, target, ...rest }: AppLinkProps) {
  const roots = useContext(AppRootsContext);
  const pathname = usePathname() ?? '';
  const opensNewTab = Boolean(target && target !== '_self');
  const local = roots !== null && !opensNewTab && isAppLocal(href, roots, pathname);

  if (local) {
    return (
      <Link href={href} prefetch={prefetch} target={target} {...rest}>
        {children}
      </Link>
    );
  }

  // 跨应用/站外:原生 <a> 整页加载。
  return (
    <a href={href} target={target} {...rest}>
      {children}
    </a>
  );
}

export default AppLink;
