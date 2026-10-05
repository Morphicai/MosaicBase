import Link from "next/link";
import type { Metadata } from "next";
import { Button } from "@optimus/design-system";
import { getArticles, getSite, siteUrl } from "../../lib/public-content";
import PublishedArticleCard from "../../components/article/PublishedArticleCard";
import { localeFromParams, localHref } from "../../lib/locale";
import { portalT } from "../../lib/i18n/portal-copy";
export async function generateMetadata({
    params,
}: {
    params: Promise<{ locale: string }>;
}): Promise<Metadata> {
    const language = localeFromParams((await params).locale);
    const site = await getSite(language);
    const url = siteUrl(site, `/${language}`);
    return {
        title: site.seo.title || site.name,
        description: site.seo.description || site.description,
        // 首页的 canonical 也要带语言段，否则两种语言指向同一个地址。
        alternates: { canonical: url },
        openGraph: {
            type: "website",
            url,
            locale: language,
            title: site.seo.title || site.name,
            description: site.seo.description || site.description,
            images: [siteUrl(site, site.seo.imageUrl || "/social-preview.png")],
        },
    };
}
export default async function Home({
    params,
}: {
    params: Promise<{ locale: string }>;
}) {
    const language = localeFromParams((await params).locale);
    const site = await getSite(language);
    let latest: Awaited<ReturnType<typeof getArticles>> | null = null;
    try {
        latest = await getArticles(1, "", "", 4, language);
    } catch {
        /* The page distinguishes unavailable content from an empty journal. */
    }
    return (
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <section className="grid gap-12 border-b border-border py-16 md:py-24 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,.75fr)] lg:items-center">
                <div>
                    <p className="mb-6 text-xs font-semibold uppercase tracking-[.18em] text-primary">
                        {site.home.eyebrow}
                    </p>
                    <h1 className="max-w-3xl font-display text-[clamp(3rem,6vw,5.75rem)] font-medium leading-[1.05] tracking-tight">
                        {site.home.title}
                    </h1>
                    <p className="mt-8 max-w-xl text-lg leading-relaxed text-muted-foreground">
                        {site.home.description}
                    </p>
                    <Button asChild className="mt-9">
                        <Link href={localHref(site.home.action.href, language)}>
                            {site.home.action.label}
                            <span aria-hidden>↗</span>
                        </Link>
                    </Button>
                </div>
                {site.home.imageUrl ? (
                    <img
                        src={site.home.imageUrl}
                        alt={site.home.title}
                        className="aspect-[4/5] w-full rounded-xl object-cover"
                    />
                ) : (
                    <div className="border-t border-border pt-7 lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0">
                        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                            {portalT("home.latest.note", language)}
                        </p>
                        {latest?.items[0] ? (
                            <div className="mt-7">
                                <PublishedArticleCard
                                    article={latest.items[0]}
                                    featured
                                />
                            </div>
                        ) : (
                            <div className="py-14">
                                <p className="font-display text-3xl leading-tight">
                                    {latest
                                        ? portalT("home.latest.empty.title", language)
                                        : portalT("home.latest.unavailable.title", language)}
                                </p>
                                <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
                                    {latest
                                        ? portalT("home.latest.empty.hint", language)
                                        : portalT("home.latest.unavailable.hint", language)}
                                </p>
                            </div>
                        )}
                    </div>
                )}
            </section>
            {site.home.highlights.length > 0 && (
                <section className="grid gap-8 border-b border-border py-12 md:grid-cols-3">
                    {site.home.highlights.map((item, index) => (
                        <div key={index}>
                            <p className="mb-3 text-xs font-semibold text-primary">
                                0{index + 1}
                            </p>
                            <h2 className="text-lg font-semibold">
                                {item.title}
                            </h2>
                            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                                {item.description}
                            </p>
                        </div>
                    ))}
                </section>
            )}
            <section className="py-14 md:py-20">
                <div className="mb-9 flex items-baseline justify-between gap-5">
                    <h2 className="font-display text-4xl">{portalT("home.recent.title", language)}</h2>
                    <Link
                        href={`/${language}/blog`}
                        className="text-sm font-semibold text-primary"
                    >
                        {portalT("home.recent.all", language)} <span aria-hidden>↗</span>
                    </Link>
                </div>
                {latest ? (
                    latest.items.length ? (
                        <div className="grid gap-x-10 md:grid-cols-2 lg:grid-cols-3">
                            {latest.items.slice(0, 3).map((article) => (
                                <PublishedArticleCard
                                    key={article.id}
                                    article={article}
                                />
                            ))}
                        </div>
                    ) : (
                        <p className="border-t border-border py-9 text-muted-foreground">
                            {portalT("home.recent.empty", language)}
                        </p>
                    )
                ) : (
                    <p
                        role="status"
                        className="border-t border-border py-9 text-muted-foreground"
                    >
                        {portalT("home.recent.unavailable", language)}
                    </p>
                )}
            </section>
        </div>
    );
}
