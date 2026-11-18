import type { Metadata } from "next";
import { headers } from "next/headers";
import { initializeSiteHost } from '@mosaic-base/site-kit/server';
import type { AuthState } from "@mosaic-base/auth-sdk";
import "./globals.css";
import { HarnessScript } from '@harness-fe/next';
import { SiteRuntime } from '@mosaic-base/site-kit/browser';
import { AppRootsProvider, ThemeProvider } from '@mosaic-base/site-kit/ui';
import LayoutClient from './LayoutClient';
import { buildRootMetadata } from '@mosaic-base/site-kit/server';
import { fetchZoneNav } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { BRAND_NAME } from "@mosaic-base/brand";
import { getSitePresentation } from '../lib/request-locale';
import { getSiteAuth } from '../lib/request-auth';

/**
 * 站点级元信息取自站点配置：站点名、描述、基准地址（publicUrl）、社交预览图。
 * 配置读不到时只剩与站点无关的部分（图标、manifest、robots），不写死站点名顶替。
 *
 * canonical 不在这里设：以前这里把 canonical 写成站点根地址，等于让每个页面都声明
 * "我是首页的副本"。现在由各页面自己声明自己（见 lib/seo.ts）。
 */
export async function generateMetadata(): Promise<Metadata> {
  return buildRootMetadata((await getSitePresentation()).site);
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
  const [{ browser: bootstrap, node }, { preference, site, language }] = await Promise.all([
    initializeSiteHost(), getSitePresentation(),
  ]);
  const [authResult, nav] = await Promise.all([
    node.bindings['auth.client'] && (requiresSession || requiresConfig) ? getSiteAuth(requiresConfig) : null,
    fetchZoneNav(uiText(language)).catch(() => []),
  ]);
  const session = authResult?.session, publicConfig = authResult?.publicConfig;
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  return (
    <html lang={language} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        {process.env.NODE_ENV === 'development' && <HarnessScript
          projectId="mosaic-default-site"
          displayName={`${BRAND_NAME} default site`}
          mcpUrl="ws://127.0.0.1:47729/ws"
        />}
        <ThemeProvider defaultTheme="auto" storageKey="optimus-theme">
          <SiteRuntime bootstrap={bootstrap} realmKey={realmKey} initialState={initialState} initialConfig={publicConfig?.data || undefined} initialLocale={preference} defaultLanguage={language} languageFromUrl={false}>
            {/* 本应用服务的命名空间根('' = 站点首页):AppLink 靠它区分软导航与整页加载。 */}
            <AppRootsProvider roots={['', 'auth', 'profile']}>
              <LayoutClient site={site} nav={nav} preference={preference} language={language}
                canSetLocale={bootstrap.modules[bootstrap.bindings['platform.locale']]?.enabled === true}
                canSignIn={bootstrap.modules[bootstrap.bindings['auth.client']]?.enabled === true}>
                {children}
              </LayoutClient>
            </AppRootsProvider>
          </SiteRuntime>
        </ThemeProvider>
      </body>
    </html>
  );
}
