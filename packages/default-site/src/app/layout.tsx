import type { Metadata } from "next";
import { headers } from "next/headers";
import { initializeSiteHost, readRequestAuth } from '@mosaic-base/site-kit/server';
import type { AuthState } from "@mosaic-base/auth-sdk";
import "./globals.css";
import { HarnessScript } from '@harness-fe/next';
import { SiteRuntime } from '@mosaic-base/site-kit/browser';
import { AppRootsProvider, ThemeProvider } from '@mosaic-base/site-kit/ui';
import LayoutClient from './LayoutClient';
import { getChromeSite } from '@mosaic-base/site-kit/server';
import { buildRootMetadata } from '@mosaic-base/site-kit/server';
import { fetchZoneNav } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { BRAND_NAME } from "@mosaic-base/brand";

/**
 * 站点级元信息取自站点配置：站点名、描述、基准地址（publicUrl）、社交预览图。
 * 配置读不到时只剩与站点无关的部分（图标、manifest、robots），不写死站点名顶替。
 *
 * canonical 不在这里设：以前这里把 canonical 写成站点根地址，等于让每个页面都声明
 * "我是首页的副本"。现在由各页面自己声明自己（见 lib/seo.ts）。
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
  const pagePath = requestHeaders.get('x-mosaic-page-path') || '';
  const requiresConfig = pagePath === '/auth' || pagePath.startsWith('/auth/');
  const requiresSession = Boolean(requestHeaders.get('cookie')?.includes('clientAccessToken=')) || pagePath === '/profile';
  const realmKey = process.env.MOSAIC_AUTH_REALM || 'default-client';
  const { browser: bootstrap, node } = await initializeSiteHost();
  const authResult = node.bindings['auth.client'] && (requiresSession || requiresConfig)
    ? await readRequestAuth(new Headers(requestHeaders), requiresConfig) : null;
  const session = authResult?.session, publicConfig = authResult?.publicConfig;
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  // 语言前缀页面的 lang 来自 proxy 写入的 x-mosaic-locale；其余页面保持原来的 "en"。
  const locale = requestHeaders.get('x-mosaic-locale') || undefined;
  const htmlLang = locale || 'en';
  // 页头页脚的站点配置：有语言前缀的页面用该语言，其余页面用默认语言。读不到时为 null，不抛错。
  const site = await getChromeSite(locale);
  // 全局导航 = 注册数据驱动(随业务启停联动);目录不可用时降级为空导航,不阻断渲染。
  const nav = await fetchZoneNav(uiText(locale)).catch(() => []);

  return (
    <html lang={htmlLang} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        {/*
          白屏修复(rel=expect + cross-document View Transitions 配套):
          href 的目标刻意不放任何元素——按 HTML 规范,rel=expect 的渲染阻塞在
          "目标被解析"或"文档解析完成"二者之一解除;这里利用后者,让首绘与过渡
          快照等到 React 流式输出全部到达、$RC 把 Suspense 内容换入 DOM 之后。
          若将来要改成显式标记,标记必须落在最后一个流式 chunk(不能放在布局的
          children 之后——那会随 shell 提前解析,重新放行出白屏快照)。
        */}
        <link rel="expect" href="#mosaic-content-ready" blocking="render" />
        {process.env.NODE_ENV === 'development' && <HarnessScript
          projectId="mosaic-default-site"
          displayName={`${BRAND_NAME} default site`}
          mcpUrl="ws://127.0.0.1:47729/ws"
        />}
        <ThemeProvider defaultTheme="auto" storageKey="optimus-theme">
          <SiteRuntime bootstrap={bootstrap} realmKey={realmKey} initialState={initialState} initialConfig={publicConfig?.data || undefined} defaultLanguage={site?.language}>
            {/* 本应用服务的命名空间根('' = 站点首页):AppLink 靠它区分软导航与整页加载。 */}
            <AppRootsProvider roots={['', 'auth', 'profile']}>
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
