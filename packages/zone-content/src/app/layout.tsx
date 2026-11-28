import type { Metadata } from "next";
import { headers } from "next/headers";
import { initializeSiteHost, readRequestAuth } from '@mosaic-base/site-kit/server';
import type { AuthState } from "@mosaic-base/auth-sdk";
import "./globals.css";
import "./publications.css";
import { SiteRuntime } from '@mosaic-base/site-kit/browser';
import { AppRootsProvider, ThemeProvider } from '@mosaic-base/site-kit/ui';
import { getChromeSite, buildRootMetadata } from '@mosaic-base/site-kit/server';
import { blogPreference } from '../lib/blog';

/**
 * 站点级元信息取自站点配置：站点名、描述、基准地址（publicUrl）、社交预览图。
 * 配置读不到时只剩与站点无关的部分（图标、manifest、robots），不写死站点名顶替。
 *
 * canonical 不在这里设：由各页面自己声明自己（见 site-kit 的 buildPageMetadata）。
 * 兼容页面先读路径语言；无前缀博客读访客语言偏好。
 */
export async function generateMetadata(): Promise<Metadata> {
  const locale = (await headers()).get('x-mosaic-locale') || (await blogPreference()).locale;
  return buildRootMetadata(await getChromeSite(locale));
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  const preference = await blogPreference();
  // 业务 zone 没有登录/个人中心路由;只有携带会话 cookie 的访客才需要服务端核验身份,
  // 让页头显示已登录形态(与壳根布局同一语义,去掉壳专属的 /auth 配置分支)。
  const requiresSession = Boolean(requestHeaders.get('cookie')?.includes('clientAccessToken='));
  const realmKey = process.env.MOSAIC_AUTH_REALM || 'default-client';
  const { browser: bootstrap, node } = await initializeSiteHost();
  const authResult = node.bindings['auth.client'] && requiresSession
    ? await readRequestAuth(new Headers(requestHeaders), false) : null;
  const session = authResult?.session;
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  const locale = requestHeaders.get('x-mosaic-locale') || preference.locale;
  const htmlLang = locale.startsWith('zh') ? 'zh-CN' : 'en-US';
  // 页头页脚的站点配置：有语言前缀的页面用该语言，其余页面用默认语言。读不到时为 null，不抛错。
  const site = await getChromeSite(locale);

  return (
    <html lang={htmlLang} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        <ThemeProvider defaultTheme="auto" storageKey="mosaic-theme">
          <SiteRuntime bootstrap={bootstrap} realmKey={realmKey} initialState={initialState} defaultLanguage={site?.language} initialLocale={preference}>
            <AppRootsProvider roots={['blog', 'news', 'announcements', 'article', 'preview']}>
              {children}
            </AppRootsProvider>
          </SiteRuntime>
        </ThemeProvider>
      </body>
    </html>
  );
}
