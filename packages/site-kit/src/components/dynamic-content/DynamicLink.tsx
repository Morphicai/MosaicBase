/**
 * DynamicLink - 动态链接组件
 * 从后台配置自动获取并渲染链接
 */

'use client';

import { useEffect, useState } from 'react';
// 内容链接经 AppLink 分流:同应用目标走 next/link 软导航,跨应用目标整页加载
// (链接目标是后台配置的任意页面命名空间,可能属于另一个独立应用)。
import AppLink from '../AppLink';
import { useSiteRuntime } from '../../platform/browser';

export interface DynamicLinkProps {
  contentKey: string;
  defaultHref?: string;
  className?: string;
  children: React.ReactNode;
  target?: '_self' | '_blank' | '_parent' | '_top';
  rel?: string;
  onLoad?: (href: string) => void;
}

export function DynamicLink({
  contentKey,
  defaultHref = '#',
  className = '',
  children,
  target,
  rel,
  onLoad,
}: DynamicLinkProps) {
  const { getSdk, epoch } = useSiteRuntime();
  const [href, setHref] = useState<string>(defaultHref);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;

    async function fetchURL() {
      try {
        setIsLoading(true);
        const url = await (await getSdk('mosaic.content.dynamic')).getURL(contentKey, defaultHref);
        
        if (isMounted) {
          setHref(url);
          onLoad?.(url);
        }
      } catch (error) {
        console.error(`Failed to load dynamic link: ${contentKey}`, error);
        if (isMounted) {
          setHref(defaultHref);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    fetchURL();

    return () => {
      isMounted = false;
    };
  }, [getSdk, epoch, contentKey, defaultHref, onLoad]);

  // 判断是否是外部链接
  const isExternal = href.startsWith('http://') || href.startsWith('https://');

  if (isExternal) {
    return (
      <a
        href={href}
        className={className}
        target={target || '_blank'}
        rel={rel || 'noopener noreferrer'}
      >
        {children}
      </a>
    );
  }

  return (
    <AppLink
      href={href}
      className={className}
      target={target}
      rel={rel}
    >
      {children}
    </AppLink>
  );
}

