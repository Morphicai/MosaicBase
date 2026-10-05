import type { Metadata } from "next";
import { headers } from "next/headers";
import { createServerAuthClient } from "@optimus/auth-sdk";
import type { AuthState } from "@optimus/auth-sdk";
import "./globals.css";
import { HarnessScript } from '@harness-fe/next';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { AuthProvider } from '@optimus/auth-ui';
import { ThemeProvider } from '../design-system';
import LayoutClient from './LayoutClient';
import { getChromeSite } from '../lib/site-chrome';

// 获取网站 URL，优先使用环境变量，否则使用默认值
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://example.com';
const siteName = 'Optimus';
const siteDescription = 'Providing efficient and reliable modern solutions for developers and enterprises, including API services, business demos, documentation center, and more.';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: `${siteName} - Modern Enterprise Solutions Platform`,
    template: `%s | ${siteName}`,
  },
  description: siteDescription,
  keywords: [
    'Optimus',
    'API',
    'Enterprise Solutions',
    'Developer Platform',
    'Business Demo',
    'CMS',
    'Content Management System',
    'Enterprise Software',
    'Developer Tools',
  ],
  authors: [{ name: 'Optimus Team' }],
  creator: 'Optimus',
  publisher: 'Optimus',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [
      { url: '/apple-touch-icon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/favicon.svg',
  },
  manifest: '/manifest.json',
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: siteUrl,
    siteName: siteName,
    title: `${siteName} - Modern Enterprise Solutions Platform`,
    description: siteDescription,
    images: [
      {
        url: '/logo.svg',
        width: 1200,
        height: 630,
        alt: `${siteName} Logo`,
        type: 'image/svg+xml',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${siteName} - Modern Enterprise Solutions Platform`,
    description: siteDescription,
    images: ['/logo.svg'],
    creator: '@optimus',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  verification: {
    // 可以在这里添加 Google Search Console 和 Bing 验证码
    // google: 'your-google-verification-code',
    // yandex: 'your-yandex-verification-code',
    // bing: 'your-bing-verification-code',
  },
  alternates: {
    canonical: siteUrl,
  },
  category: 'technology',
};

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
          displayName="Optimus C端门户"
          mcpUrl="ws://127.0.0.1:47729/ws"
        />
        <ThemeProvider defaultTheme="auto" storageKey="optimus-theme">
          <AuthProvider realmKey={realmKey} apiBaseUrl="/api" initialState={initialState} initialConfig={publicConfig?.data || undefined}>
            <LayoutClient site={site}>
              {children}
            </LayoutClient>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
