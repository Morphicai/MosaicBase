import type { Metadata } from "next";
import { headers } from "next/headers";
import { officialModule } from "@mosaic-base/shell/bootstrap";
import { buildRootMetadata, getChromeSite, initializeSiteHost, readMosaicPageMount, readPortalMount, readRequestAuth } from '@mosaic-base/site-kit/server';
import type { AuthState } from "@mosaic-base/auth-sdk";
import { writingDirection } from '@mosaic-base/site-kit';
import "./globals.css";
import "./publications.css";
import { SiteRuntime } from '@mosaic-base/site-kit/browser';
import { AppRootsProvider, ThemeProvider } from '@mosaic-base/site-kit/ui';
import { blogPreference, readContentChrome } from '../lib/blog';
import { ContentLayout } from '../components/blog/ContentLayout';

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
  const mount = readPortalMount(requestHeaders);
  const preference = await blogPreference();
  const pagePath = requestHeaders.get('x-mosaic-page-path') || '';
  const preview = /^\/[^/]+\/preview(?:\/|$)/.test(pagePath);
  const fixedLanguage = requestHeaders.get('x-mosaic-locale');
  const locale = fixedLanguage || preference.locale;
  const language = locale;
  const requiresSession = Boolean(requestHeaders.get('cookie')?.includes('clientAccessToken='));
  const realmKey = mount?.sessionRealm || process.env.MOSAIC_AUTH_REALM || 'default-client';
  const host = preview ? null : await initializeSiteHost().catch(() => null);
  const bootstrap = host?.browser;
  const [chrome, authResult] = await Promise.all([
    bootstrap ? readContentChrome(fixedLanguage ?? undefined) : null,
    host && officialModule(host.node, 'mosaic.auth') && requiresSession ? readRequestAuth(new Headers(requestHeaders)) : null,
  ]);
  const session = authResult?.session;
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  return (
    <html lang={language} dir={writingDirection(language)} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        <ThemeProvider defaultTheme="auto" storageKey="mosaic-theme">
          <AppRootsProvider roots={mount ? null : []}>
            {bootstrap && chrome ? <SiteRuntime navigationMount={readMosaicPageMount(requestHeaders)} navigation={mount ? { origin: mount.origin, prefix: mount.prefix, original: mount.original } : undefined} bootstrap={bootstrap} realmKey={realmKey} initialState={initialState}
              restoreSiteSession={Boolean(mount?.sessionRealm)} defaultLanguage={language} initialLocale={preference} languageFromUrl={Boolean(fixedLanguage)}>
              <ContentLayout chrome={chrome}
                canSetLocale={!fixedLanguage && officialModule(bootstrap, 'mosaic.locale')?.enabled === true}
                canSignIn={(!mount || Boolean(mount.sessionRealm)) && officialModule(bootstrap, 'mosaic.auth')?.enabled === true}>
                {children}
              </ContentLayout>
            </SiteRuntime> : preview ? children : <main className="flex-1">{children}</main>}
          </AppRootsProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
