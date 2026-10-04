import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getArticle, getSite, siteUrl } from "../../../lib/public-content";
async function published(slug: string) {
    const article = await getArticle(slug);
    if (!article) notFound();
    return article;
}
export async function generateMetadata({
    params,
}: {
    params: Promise<{ slug: string }>;
}): Promise<Metadata> {
    const { slug } = await params,
        article = await published(slug),
        site = await getSite();
    const url = siteUrl(site, "/blog/" + article.slug),
        description =
            article.seoDescription || article.summary || site.description;
    return {
        title: article.seoTitle || article.title,
        description,
        keywords: article.seoKeywords
            ?.split(",")
            .map((value) => value.trim())
            .filter(Boolean),
        alternates: { canonical: url },
        openGraph: {
            type: "article",
            url,
            title: article.seoTitle || article.title,
            description,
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
    params: Promise<{ slug: string }>;
}) {
    const { slug } = await params,
        article = await published(slug),
        site = await getSite();
    const jsonLd = {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: article.title,
        description: article.summary,
        datePublished: article.publishedAt,
        mainEntityOfPage: siteUrl(site, "/blog/" + article.slug),
        publisher: { "@type": "Organization", name: site.name },
        ...(article.coverImages?.[0]
            ? { image: siteUrl(site, article.coverImages[0]) }
            : {}),
    };
    return (
        <div className="mx-auto max-w-4xl px-5 py-12 sm:px-8 md:py-20">
            <Link href="/blog" className="text-sm font-semibold text-primary">
                ← All stories
            </Link>
            <article className="mt-9">
                <header className="mb-9">
                    <p className="mb-5 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                        {article.category?.name || "Journal"}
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
