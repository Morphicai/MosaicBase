import Link from "next/link";
import type { Metadata } from "next";
import { Button, Input, Label } from "@optimus/design-system";
import { getArticles, getSite, siteUrl } from "../../../lib/public-content";
import PublishedArticleCard from "../../../components/article/PublishedArticleCard";
import { localeFromParams } from "../../../lib/locale";
import { portalT } from "../../../lib/i18n/portal-copy";
export async function generateMetadata({
    params,
}: {
    params: Promise<{ locale: string }>;
}): Promise<Metadata> {
    const language = localeFromParams((await params).locale);
    const site = await getSite(language);
    const url = siteUrl(site, `/${language}/blog`);
    return {
        title: "Journal",
        description: site.description,
        // canonical 指向该语言自身的地址。
        alternates: { canonical: url },
        openGraph: { url, title: "Journal — " + site.name, locale: language },
    };
}
export default async function BlogPage({
    params,
    searchParams,
}: {
    params: Promise<{ locale: string }>;
    searchParams: Promise<Record<string, string>>;
}) {
    const language = localeFromParams((await params).locale);
    const query = await searchParams;
    const page = Math.max(1, Math.min(100000, Number(query.page) || 1)),
        keyword = query.keyword || "",
        category = query.category || "";
    const result = await getArticles(page, keyword, category, 12, language);
    // 分页链接保留语言段——否则翻到第二页会掉回默认语言。
    const pageLink = (n: number) =>
        `/${language}/blog?` +
        new URLSearchParams({
            page: String(n),
            ...(keyword ? { keyword } : {}),
            ...(category ? { category } : {}),
        });
    return (
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-8 md:py-20">
            <div className="flex flex-wrap items-end justify-between gap-8 border-b border-border pb-10">
                <div>
                    <p className="mb-4 text-xs font-semibold uppercase tracking-widest text-primary">
                        {portalT("blog.list.eyebrow", language)}
                    </p>
                    <h1 className="font-display text-6xl font-medium leading-tight">
                        {portalT("blog.list.title", language)}
                    </h1>
                    <p className="mt-5 text-lg text-muted-foreground">
                        {portalT("blog.list.hint", language)}
                    </p>
                </div>
                <form
                    action={`/${language}/blog`}
                    className="flex w-full items-end gap-2 sm:w-auto"
                >
                    <div className="min-w-0 flex-1">
                        <Label htmlFor="blog-search">{portalT("blog.search.label", language)}</Label>
                        <Input
                            id="blog-search"
                            name="keyword"
                            defaultValue={keyword}
                            placeholder={portalT("blog.search.placeholder", language)}
                        />
                    </div>
                    {category && (
                        <input type="hidden" name="category" value={category} />
                    )}
                    <Button type="submit" variant="outline">
                        {portalT("blog.search.action", language)}
                    </Button>
                </form>
            </div>
            {result.items.length ? (
                <div className="grid gap-x-10 pt-8 md:grid-cols-2 lg:grid-cols-3">
                    {result.items.map((article) => (
                        <PublishedArticleCard
                            key={article.id}
                            article={article}
                        />
                    ))}
                </div>
            ) : (
                <section className="py-20">
                    <h2 className="font-display text-3xl">
                        {keyword || category
                            ? portalT("blog.empty.filtered.title", language)
                            : portalT("blog.empty.all.title", language)}
                    </h2>
                    <p className="mt-4 text-muted-foreground">
                        {keyword || category
                            ? portalT("blog.empty.filtered.hint", language)
                            : portalT("blog.empty.all.hint", language)}
                    </p>
                    {(keyword || category) && (
                        <Link
                            href={`/${language}/blog`}
                            className="mt-6 inline-block font-semibold text-primary"
                        >
                            {portalT("blog.empty.browse", language)}
                        </Link>
                    )}
                </section>
            )}
            {result.totalPages > 1 && (
                <nav
                    aria-label={portalT("blog.detail.pagination", language)}
                    className="mt-10 flex items-center justify-between border-t border-border pt-6"
                >
                    {page > 1 ? (
                        <Button asChild variant="ghost">
                            <Link href={pageLink(page - 1)}>{portalT("blog.pager.previous", language)}</Link>
                        </Button>
                    ) : (
                        <span />
                    )}
                    <span className="text-sm text-muted-foreground">
                        {page} / {result.totalPages}
                    </span>
                    {page < result.totalPages ? (
                        <Button asChild variant="ghost">
                            <Link href={pageLink(page + 1)}>{portalT("blog.pager.next", language)}</Link>
                        </Button>
                    ) : (
                        <span />
                    )}
                </nav>
            )}
        </div>
    );
}
