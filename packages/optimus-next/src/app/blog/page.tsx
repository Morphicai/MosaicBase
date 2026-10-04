import Link from "next/link";
import type { Metadata } from "next";
import { Button, Input, Label } from "@optimus/design-system";
import { getArticles, getSite, siteUrl } from "../../lib/public-content";
import PublishedArticleCard from "../../components/article/PublishedArticleCard";
export async function generateMetadata(): Promise<Metadata> {
    const site = await getSite();
    return {
        title: "Journal",
        description: site.description,
        alternates: { canonical: siteUrl(site, "/blog") },
        openGraph: {
            url: siteUrl(site, "/blog"),
            title: "Journal — " + site.name,
        },
    };
}
export default async function BlogPage({
    searchParams,
}: {
    searchParams: Promise<Record<string, string>>;
}) {
    const query = await searchParams;
    const page = Math.max(1, Math.min(100000, Number(query.page) || 1)),
        keyword = query.keyword || "",
        category = query.category || "";
    const result = await getArticles(page, keyword, category);
    const pageLink = (n: number) =>
        "/blog?" +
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
                        STORIES & NOTES
                    </p>
                    <h1 className="font-display text-6xl font-medium leading-tight">
                        The journal.
                    </h1>
                    <p className="mt-5 text-lg text-muted-foreground">
                        A collection of ideas, discoveries and new perspectives.
                    </p>
                </div>
                <form
                    action="/blog"
                    className="flex w-full items-end gap-2 sm:w-auto"
                >
                    <div className="min-w-0 flex-1">
                        <Label htmlFor="blog-search">Search stories</Label>
                        <Input
                            id="blog-search"
                            name="keyword"
                            defaultValue={keyword}
                            placeholder="A title or topic"
                        />
                    </div>
                    {category && (
                        <input type="hidden" name="category" value={category} />
                    )}
                    <Button type="submit" variant="outline">
                        Search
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
                            ? "No matching stories."
                            : "A fresh start."}
                    </h2>
                    <p className="mt-4 text-muted-foreground">
                        {keyword || category
                            ? "Try another topic or browse all published stories."
                            : "Published stories will appear here."}
                    </p>
                    {(keyword || category) && (
                        <Link
                            href="/blog"
                            className="mt-6 inline-block font-semibold text-primary"
                        >
                            Browse all stories
                        </Link>
                    )}
                </section>
            )}
            {result.totalPages > 1 && (
                <nav
                    aria-label="Journal pagination"
                    className="mt-10 flex items-center justify-between border-t border-border pt-6"
                >
                    {page > 1 ? (
                        <Button asChild variant="ghost">
                            <Link href={pageLink(page - 1)}>Previous</Link>
                        </Button>
                    ) : (
                        <span />
                    )}
                    <span className="text-sm text-muted-foreground">
                        {page} / {result.totalPages}
                    </span>
                    {page < result.totalPages ? (
                        <Button asChild variant="ghost">
                            <Link href={pageLink(page + 1)}>Next</Link>
                        </Button>
                    ) : (
                        <span />
                    )}
                </nav>
            )}
        </div>
    );
}
