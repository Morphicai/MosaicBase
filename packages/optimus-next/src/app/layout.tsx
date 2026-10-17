import type { Metadata } from "next";
import { headers } from "next/headers";
import { createServerAuthClient } from "@mosaic-base/auth-sdk";
import type { AuthState } from "@mosaic-base/auth-sdk";
import "./globals.css";
import { HarnessScript } from '@harness-fe/next';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { PortalAuthOwner } from '../components/PortalAuthOwner';
import { ThemeProvider } from '../design-system';
import LayoutClient from './LayoutClient';
import { getChromeSite } from '../lib/site-chrome';
import { buildRootMetadata } from '../lib/seo';
import { BRAND_NAME } from "@mosaic-base/brand";

/**
 * 站点级元信息取自站点配置：站点名、描述、基准地址（publicUrl）、社交预览图。
 * 配置读不到时只剩与站点无关的部分（图标、manifest、robots），不写死站点名顶替。
 *
 * canonical 不在这里设：以前这里把 canonical 写成站点根地址，等于让每个页面都声明
 * "我是首页的副本"。现在由各页面自己声明自己（见 lib/seo.ts）。
 */
export async function generateMetadata(): Promise<Metadata> {
  const locale = (await headers()).get('x-optimus-locale') || undefined;
  return buildRootMetadata(await getChromeSite(locale));
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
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
  auth.dispose();
  const initialState: AuthState = !session
    ? { status: 'anonymous', user: null, realmKey }
    : session.error
      ? { status: 'unavailable', user: null, realmKey }
      : { status: session.data.user ? 'authenticated' : 'anonymous', user: session.data.user, realmKey };

  // 语言前缀页面的 lang 来自 proxy 写入的 x-optimus-locale；其余页面保持原来的 "en"。
  const locale = requestHeaders.get('x-optimus-locale') || undefined;
  const htmlLang = locale || 'en';
  // 页头页脚的站点配置：有语言前缀的页面用该语言，其余页面用默认语言。读不到时为 null，不抛错。
  const site = await getChromeSite(locale);

  return (
    <html lang={htmlLang} suppressHydrationWarning>
      <body className="antialiased min-h-screen flex flex-col bg-background text-foreground">
        {/* harness-fe 运行时观测：C 端门户接入本机 solo daemon(47729,与
            optimus-ui 同一个,agent 侧才能在一处看到两个前端)。mcpUrl 的 /ws
            路径必须显式写——组件默认值不带路径,与 daemon 的 WS 端点对不上。
            Server Component 同时注册 node-runtime,SSR 与浏览器事件落同一
            session 时间线。生产构建下自动 render null,零注入。 */}
        <HarnessScript
          projectId="optimus-portal"
          displayName={`${BRAND_NAME} C端门户`}
          mcpUrl="ws://127.0.0.1:47729/ws"
        />
        <ThemeProvider defaultTheme="auto" storageKey="optimus-theme">
          <PortalAuthOwner realmKey={realmKey} initialState={initialState} initialConfig={publicConfig?.data || undefined}>
            <LayoutClient site={site}>
              {children}
            </LayoutClient>
          </PortalAuthOwner>
        </ThemeProvider>
      </body>
    </html>
  );
}
