import type { Metadata } from "next";
import { getSite, siteUrl } from "../../lib/public-content";
import { localeFromParams } from "../../lib/locale";

/**
 * 公开页面的语言段布局。
 *
 * 这里**不**渲染 `<html>`——`<html lang>` 由根布局决定（App Router 里同时只能有
 * 一处 `<html>`），语言经由 `proxy.ts` 写下的 `x-optimus-locale` 请求头传到根布局。
 * 本布局负责按语言取站点文案并生成该语言的 metadata。
 */
export async function generateMetadata({
    params,
}: {
    params: Promise<{ locale: string }>;
}): Promise<Metadata> {
    const language = localeFromParams((await params).locale);
    const site = await getSite(language);
    return {
        metadataBase: new URL(site.publicUrl),
        title: { default: site.seo.title || site.name, template: `%s | ${site.name}` },
        description: site.seo.description || site.description,
        openGraph: {
            siteName: site.name,
            type: "website",
            locale: language,
            images: [siteUrl(site, site.seo.imageUrl || "/social-preview.png")],
        },
    };
}

export default function LocaleLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return children;
}
