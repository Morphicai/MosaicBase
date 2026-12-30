import type { Metadata } from "next";
import { headers } from "next/headers";
import { officialModule } from "@mosaic-base/shell/bootstrap";
import { initializeSiteHost } from '@mosaic-base/site-kit/server';
import type { AuthState } from "@mosaic-base/auth-sdk";
import "./globals.css";
import { HarnessScript } from '@harness-fe/next';
import { SiteRuntime } from '@mosaic-base/site-kit/browser';
import { AppRootsProvider, SiteLayout, ThemeProvider } from '@mosaic-base/site-kit/ui';
import { buildRootMetadata } from '@mosaic-base/site-kit/server';
import { fetchSiteMenu, fetchSiteHome, fetchZoneNav, publicSiteText, readMosaicPageMount, readPortalMount } from '@mosaic-base/site-kit/server';
import { uiText, writingDirection } from '@mosaic-base/site-kit';
import { BRAND_NAME } from "@mosaic-base/brand";
import { getSitePresentation } from '../lib/request-locale';
import { getSiteAuth } from '../lib/request-auth';
import { homeCopyPreviewApi } from '../lib/home-copy-preview';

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
  const mount = readPortalMount(requestHeaders);
  const pagePath = requestHeaders.get('x-mosaic-page-path') || '';
  const requiresConfig = pagePath === '/auth' || pagePath.startsWith('/auth/');
  const requiresSession = Boolean(requestHeaders.get('cookie')?.includes('clientAccessToken=')) || pagePath === '/profile';
  const realmKey = process.env.MOSAIC_AUTH_REALM || 'default-client';
  const preview = homeCopyPreviewApi();
  const [host, { preference, site, language }] = await Promise.all([
    preview ? null : initializeSiteHost().catch(() => null), getSitePresentation(),
  ]);
  const bootstrap = host?.browser;
  const copy = await publicSiteText(language);
  const [authResult, nav, menu, homeHref] = await Promise.all([
    host && officialModule(host.node, 'mosaic.auth') && (requiresSession || requiresConfig) ? getSiteAuth(requiresConfig) : null,
    bootstrap ? fetchZoneNav(uiText(language), copy, language, mount?.origin).catch(() => []) : [],
    bootstrap ? fetchSiteMenu(language).catch(() => null) : null,
    bootstrap ? fetchSiteHome(mount?.origin).catch(() => mount ? null : "/") : (mount ? null : "/"),
  ]);
  const session = authResult?.session, publicConfig = authResult?.publicConfig;
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  return (
    <html lang={language} dir={writingDirection(language)} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        {process.env.NODE_ENV === 'development' && !preview && <HarnessScript
          projectId="mosaic-default-site"
          displayName={`${BRAND_NAME} default site`}
          mcpUrl="ws://127.0.0.1:47729/ws"
        />}
        <ThemeProvider defaultTheme="auto" storageKey="mosaic-theme">
          {/* On a new installation Core does not issue a Shell bootstrap until Setup is complete. */}
          <AppRootsProvider roots={mount ? null : ['', 'auth', 'profile']}>
            {bootstrap ? <SiteRuntime navigationMount={readMosaicPageMount(requestHeaders)} navigation={mount ? { origin: mount.origin, prefix: mount.prefix, original: mount.original } : undefined} bootstrap={bootstrap} realmKey={realmKey} initialState={initialState} initialConfig={publicConfig?.data || undefined} initialLocale={preference} defaultLanguage={language} languageFromUrl={false}>
              {pagePath.startsWith('/auth/login-embed') ? <main>{children}</main> : <SiteLayout homeHref={homeHref} site={site} nav={nav} menu={menu} preference={preference} language={language} copy={copy}
                canSetLocale={officialModule(bootstrap, 'mosaic.locale')?.enabled === true}
                canSignIn={!mount && officialModule(bootstrap, 'mosaic.auth')?.enabled === true}>
                {children}
              </SiteLayout>}
            </SiteRuntime> : <main className="flex-1">
              {requiresConfig || pagePath === '/profile' ? <p className="site-container py-16" role="status">
                {copy['auth.methodsUnavailable']}
              </p> : children}
            </main>}
          </AppRootsProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
