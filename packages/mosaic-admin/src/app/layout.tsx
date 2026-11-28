import type { Metadata } from "next";
import type { ReactNode } from "react";
import { HarnessScript } from "@harness-fe/next";
import { BRAND_NAME } from "@mosaic-base/brand";
import { dictionary } from "@/lib/dictionary";
import { homeCopyPilotEnabled } from "@/lib/home-copy-pilot";
import { Providers } from "@/components/providers";
import { DevelopmentObservationBoundary } from "@/components/development-observation-boundary";
import "./globals.css";
export const metadata: Metadata = {
  title: { default: BRAND_NAME + " Admin", template: "%s | " + BRAND_NAME },
  robots: { index: false, follow: false },
  icons: { icon: [{ url: "/favicon.svg", type: "image/svg+xml" }, { url: "/favicon.ico" }] },
};
export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale, t } = await dictionary();
  return (
    <html lang={locale} suppressHydrationWarning>
      <body>
        {/* harness-fe 运行时观测：与 mosaic-portal 同一个本机 solo daemon(47729)，
            新后台 SSR 与浏览器事件落同一 session 时间线，便于开发调试。 */}
        {process.env.NODE_ENV === "development" && !homeCopyPilotEnabled() && <DevelopmentObservationBoundary><HarnessScript
          projectId="mosaic-admin"
          displayName={`${BRAND_NAME} 管理后台`}
          mcpUrl="ws://127.0.0.1:47729/ws"
        /></DevelopmentObservationBoundary>}
        <Providers t={t} locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
