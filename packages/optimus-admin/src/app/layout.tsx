import type { Metadata } from "next";
import { ThemeProvider } from "@optimus/design-system";
import "./globals.css";
export const metadata: Metadata = {
    title: { default: "Morphix 管理后台", template: "%s | Morphix" },
    description: "内容、配置与身份管理",
    robots: { index: false, follow: false },
};
export default function RootLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <html lang="zh-CN" suppressHydrationWarning>
            <body>
                <ThemeProvider>{children}</ThemeProvider>
            </body>
        </html>
    );
}
