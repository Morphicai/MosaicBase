import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getArticle, getSite, siteUrl } from "../../../../lib/public-content";
import { localeFromParams } from "../../../../lib/locale";
import type { ResolvedSiteConfig } from "@optimus/site-contract";
import { portalT } from "../../../../lib/i18n/portal-copy";
async function published(slug: string, language: string) {
    const article = await getArticle(slug, language);
    if (!article) notFound();
    return article;
}
/**
 * 同一译文组里**确实已发布**的其他语言 URL。
 *
 * 只列查得到的那几种：另一种语言还是草稿或根本没有译文时，它的 URL 会 404，
 * 把 404 的地址写进 hreflang 等于让搜索引擎去爬一个死链（design.md D5）。
 */
async function publishedAlternates(
    slug: string,
    language: string,
    site: ResolvedSiteConfig,
): Promise<Record<string, string>> {
    const others = site.enabledLanguages.filter((code) => code !== language);
    const found = await Promise.all(
        others.map(async (code) => {
            const article = await getArticle(slug, code);
            // 只有在两种语言下 slug 相同的情况下才互为对应地址；slug 不同时
            // 无法从当前上下文推断对方地址，宁可不声明也不声明错的。
            return article && article.slug === slug ? [code, slug] : null;
        }),
    );
    return Object.fromEntries(
        found.filter((entry): entry is [string, string] => entry !== null)
            .map(([code, value]) => [code, siteUrl(site, `/${code}/blog/${value}`)]),
    );
}
export async function generateMetadata({
    params,
}: {
    params: Promise<{ slug: string; locale: string }>;
}): Promise<Metadata> {
    const { slug, locale } = await params,
        language = localeFromParams(locale),
        article = await published(slug, language),
        site = await getSite(language);
    const url = siteUrl(site, `/${language}/blog/` + article.slug),
        description =
            article.seoDescription || article.summary || site.description;
    return {
        title: article.seoTitle || article.title,
        description,
        keywords: article.seoKeywords
            ?.split(",")
            .map((value) => value.trim())
            .filter(Boolean),
        // canonical 指向该语言自身的地址，不指向默认语言——否则另一种语言的
        // 页面会被判定成重复内容。
        alternates: {
            canonical: url,
            languages: {
                [language]: url,
                ...(await publishedAlternates(article.slug, language, site)),
            },
        },
        openGraph: {
            type: "article",
            url,
            title: article.seoTitle || article.title,
            description,
            locale: language,
            publishedTime: article.publishedAt,
            images: [
                siteUrl(
                    site,
                    article.coverImages?.[0] ||
                        site.seo.imageUrl ||
                        "/social-preview.png",
                ),
            ],
        },
    };
}
export default async function ArticlePage({
    params,
}: {
    params: Promise<{ slug: string; locale: string }>;
}) {
    const { slug, locale } = await params,
        language = localeFromParams(locale),
        article = await published(slug, language),
        site = await getSite(language);
    const jsonLd = {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: article.title,
        description: article.summary,
        datePublished: article.publishedAt,
        mainEntityOfPage: siteUrl(site, `/${language}/blog/` + article.slug),
        publisher: { "@type": "Organization", name: site.name },
        ...(article.coverImages?.[0]
            ? { image: siteUrl(site, article.coverImages[0]) }
            : {}),
    };
    return (
        <div className="mx-auto max-w-4xl px-5 py-12 sm:px-8 md:py-20">
            <Link
                href={`/${language}/blog`}
                className="text-sm font-semibold text-primary"
            >
                {portalT("blog.detail.back", language)}
            </Link>
            <article className="mt-9">
                <header className="mb-9">
                    <p className="mb-5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                        {article.category?.name || portalT("blog.detail.category", language)}
                        {article.publishedAt && (
                            <>
                                {" "}
                                ·{" "}
                                <time dateTime={article.publishedAt}>
                                    {new Intl.DateTimeFormat("en", {
                                        dateStyle: "long",
                                        timeZone: "UTC",
                                    }).format(new Date(article.publishedAt))}
                                </time>
                            </>
                        )}
                    </p>
                    <h1 className="font-display text-[clamp(2.75rem,5vw,4.75rem)] font-medium leading-[1.08] tracking-tight">
                        {article.title}
                    </h1>
                    {article.summary && (
                        <p className="mt-7 text-xl leading-relaxed text-muted-foreground">
                            {article.summary}
                        </p>
                    )}
                </header>
                {article.coverImages?.[0] && (
                    <img
                        src={article.coverImages[0]}
                        alt={article.title}
                        className="mb-10 aspect-[16/10] w-full rounded-xl object-cover"
                    />
                )}
                <div
                    className="article-prose"
                    dangerouslySetInnerHTML={{ __html: article.content || "" }}
                />
            </article>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{
                    __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
                }}
            />
        </div>
    );
}
