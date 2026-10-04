import Link from "next/link";
import type { Article } from "@optimus/client-sdk";
export default function PublishedArticleCard({
    article,
    featured = false,
}: {
    article: Article;
    featured?: boolean;
}) {
    return (
        <article
            className={
                featured
                    ? "border-b border-border pb-7"
                    : "border-t border-border py-7"
            }
        >
            {article.coverImages?.[0] && (
                <Link href={`/blog/${article.slug}`} tabIndex={-1} aria-hidden>
                    <img
                        src={article.coverImages[0]}
                        alt=""
                        className="mb-6 aspect-[16/10] w-full rounded-lg object-cover"
                    />
                </Link>
            )}
            <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                {article.category?.name || "Journal"}
                {article.publishedAt && (
                    <>
                        {" "}
                        ·{" "}
                        <time dateTime={article.publishedAt}>
                            {new Intl.DateTimeFormat("en", {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                                timeZone: "UTC",
                            }).format(new Date(article.publishedAt))}
                        </time>
                    </>
                )}
            </p>
            <h2
                className={
                    featured
                        ? "font-display text-4xl leading-tight"
                        : "font-display text-3xl leading-tight"
                }
            >
                <Link
                    href={`/blog/${article.slug}`}
                    className="hover:text-primary"
                >
                    {article.title}
                </Link>
            </h2>
            {article.summary && (
                <p className="mt-4 leading-relaxed text-muted-foreground">
                    {article.summary}
                </p>
            )}
            <Link
                href={`/blog/${article.slug}`}
                className="mt-5 inline-block text-sm font-semibold text-primary"
            >
                Read story <span aria-hidden>↗</span>
            </Link>
        </article>
    );
}
