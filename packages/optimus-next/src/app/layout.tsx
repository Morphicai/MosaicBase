import type { Metadata } from "next";
import { headers } from "next/headers";
import { createServerAuthClient } from "@optimus/auth-sdk";
import type { AuthState } from "@optimus/auth-sdk";
import "./globals.css";
import { HarnessScript } from '@harness-fe/next';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import { AuthProvider } from '@optimus/auth-ui';
import { ThemeProvider } from '@optimus/design-system';
import LayoutClient from './LayoutClient';

// 获取网站 URL，优先使用环境变量，否则使用默认值
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://example.com';
const siteName = 'Morphix';
const siteDescription = 'A self-hosted content and identity platform for your website, publishing, configuration and users.';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: `${siteName} — Content and identity, in your hands`,
    template: `%s | ${siteName}`,
  },
  description: siteDescription,
  keywords: [
    'Morphix',
    'API',
    'Enterprise Solutions',
    'Developer Platform',
    'Business Demo',
    'CMS',
    'Content Management System',
    'Enterprise Software',
    'Developer Tools',
  ],
  authors: [{ name: 'Morphicai' }],
  creator: 'Morphix',
  publisher: 'Morphix',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
    shortcut: '/icon.svg',
  },
  manifest: '/manifest.json',
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: siteUrl,
    siteName: siteName,
    title: `${siteName} — Content and identity, in your hands`,
    description: siteDescription,
    images: [
      {
        url: '/social-preview.png',
        width: 1200,
        height: 630,
        alt: `${siteName} Logo`,
        type: 'image/png',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${siteName} — Content and identity, in your hands`,
    description: siteDescription,
    images: ['/social-preview.png'],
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

  return (
    <html lang="en" suppressHydrationWarning>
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
            <LayoutClient>
              {children}
            </LayoutClient>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
