import type { Metadata } from "next";
import { headers } from "next/headers";
import { createServerAuthClient } from "@optimus/auth-sdk";
import type { AuthState } from "@optimus/auth-sdk";
import "./globals.css";
import { HarnessScript } from '@harness-fe/next';
import { AuthProvider } from '@optimus/auth-ui';
import { ThemeProvider } from '@optimus/design-system';
import LayoutClient from './LayoutClient';

import { getSite, requestLanguage, siteUrl } from "../lib/public-content";
import { DEFAULT_LANGUAGE } from "../lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSite(await requestLanguage());
  const pathname = (await headers()).get("x-optimus-page-path") || "/";
  const privatePage = pathname.startsWith("/auth") || pathname.startsWith("/profile");
  return {
    metadataBase: new URL(site.publicUrl),
    title: { default: site.seo.title || site.name, template: `%s | ${site.name}` },
    description: site.seo.description || site.description,
    icons: { icon: site.logoUrl || "/icon.svg", apple: "/apple-touch-icon.png" },
    openGraph: { siteName: site.name, type: "website", images: [siteUrl(site, site.seo.imageUrl || "/social-preview.png")] },
    robots: { index: !privatePage, follow: !privatePage },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // 语言段没有命中时（例如账户页、控制台）用默认语言渲染 `<html lang>`。
  const language = (await requestLanguage()) || DEFAULT_LANGUAGE;
  const site = await getSite(language);
  const requestHeaders = await headers();
  const pagePath = requestHeaders.get('x-optimus-page-path') || '';
  const requiresConfig = pagePath === '/auth' || pagePath.startsWith('/auth/');
  const requiresSession = Boolean(requestHeaders.get('cookie')?.includes('clientAccessToken=')) || pagePath === '/profile';
  const realmKey = process.env.NEXT_PUBLIC_OPTIMUS_AUTH_REALM_KEY || 'default-client';
  const gateway = (process.env.OPTIMUS_GATEWAY_URL || process.env.OPTIMUS_API_URL || 'http://localhost:8084')
    .replace(/\/api\/?$/, '').replace(/\/$/, '');
  const auth = createServerAuthClient({ apiBaseUrl: gateway + '/api', realmKey, requestHeaders });
  const [session, publicConfig] = await Promise.all([
    requiresSession ? auth.getUser() : Promise.resolve(null),
    requiresConfig ? auth.getConfig() : Promise.resolve(null),
  ]);
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  return (
    <html lang={language} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        {/* harness-fe 运行时观测：C 端门户接入本机 solo daemon(47729,与
            optimus-ui 同一个,agent 侧才能在一处看到两个前端)。mcpUrl 的 /ws
            路径必须显式写——组件默认值不带路径,与 daemon 的 WS 端点对不上。
            Server Component 同时注册 node-runtime,SSR 与浏览器事件落同一
            session 时间线。生产构建下自动 render null,零注入。 */}
        <HarnessScript
          projectId="optimus-portal"
          displayName="Morphix Portal"
          mcpUrl="ws://127.0.0.1:47729/ws"
        />
        <ThemeProvider>
          <AuthProvider realmKey={realmKey} apiBaseUrl="/api" initialState={initialState} initialConfig={publicConfig?.data || undefined}>
            <LayoutClient site={site} language={language}>
              {children}
            </LayoutClient>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
