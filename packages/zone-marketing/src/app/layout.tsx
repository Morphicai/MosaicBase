import type { Metadata } from "next";
import { headers } from "next/headers";
import { officialModule } from "@mosaic-base/shell/bootstrap";
import { initializeSiteHost, readRequestAuth } from '@mosaic-base/site-kit/server';
import type { AuthState } from "@mosaic-base/auth-sdk";
import "./globals.css";
import { SiteRuntime } from '@mosaic-base/site-kit/browser';
import { AppRootsProvider, ThemeProvider } from '@mosaic-base/site-kit/ui';
import LayoutClient from './LayoutClient';
import { getChromeSite, buildRootMetadata, fetchZoneNav } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';

/**
 * 站点级元信息取自站点配置：站点名、描述、基准地址（publicUrl）、社交预览图。
 * 配置读不到时只剩与站点无关的部分（图标、manifest、robots），不写死站点名顶替。
 *
 * canonical 不在这里设：由各页面自己声明自己（见 site-kit 的 buildPageMetadata）。
 * 语言前缀页面的 lang 与 chrome 语言来自 proxy 写入的 `x-mosaic-locale`；
 * 无前缀页面保持原来的 "en"（与壳根布局的语义一致）。
 */
export async function generateMetadata(): Promise<Metadata> {
  const locale = (await headers()).get('x-mosaic-locale') || undefined;
  return buildRootMetadata(await getChromeSite(locale));
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  // 业务 zone 没有登录/个人中心路由;只有携带会话 cookie 的访客才需要服务端核验身份,
  // 让页头显示已登录形态(与壳根布局同一语义,去掉壳专属的 /auth 配置分支)。
  const requiresSession = Boolean(requestHeaders.get('cookie')?.includes('clientAccessToken='));
  const realmKey = process.env.MOSAIC_AUTH_REALM || 'default-client';
  const { browser: bootstrap, node } = await initializeSiteHost();
  const authResult = officialModule(node, 'mosaic.auth') && requiresSession
    ? await readRequestAuth(new Headers(requestHeaders), false) : null;
  const session = authResult?.session;
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  const locale = requestHeaders.get('x-mosaic-locale') || undefined;
  const htmlLang = locale || 'en';
  // 页头页脚的站点配置：有语言前缀的页面用该语言，其余页面用默认语言。读不到时为 null，不抛错。
  const site = await getChromeSite(locale);
  // 全局导航 = 注册数据驱动(随业务启停联动);目录不可用时降级为空导航,不阻断渲染。
  const nav = await fetchZoneNav(uiText(locale), undefined, locale).catch(() => []);

  return (
    <html lang={htmlLang} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        <ThemeProvider defaultTheme="auto" storageKey="mosaic-theme">
          <SiteRuntime bootstrap={bootstrap} realmKey={realmKey} initialState={initialState} defaultLanguage={site?.language}>
            {/* 本应用服务的命名空间根:products/use-cases/pricing/components。AppLink 靠它区分软导航与整页加载。 */}
            <AppRootsProvider roots={['products', 'use-cases', 'pricing', 'components']}>
              <LayoutClient site={site} nav={nav}>
                {children}
              </LayoutClient>
            </AppRootsProvider>
          </SiteRuntime>
        </ThemeProvider>
      </body>
    </html>
  );
}
