"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
    Badge,
    Button,
    Card,
    Input,
    Label,
    Select,
    Table,
} from "@optimus/design-system";
import type { Article, Category } from "../lib/content";
import { useAdminLanguage } from "../lib/i18n/client";

export default function ContentList({
    articles,
    categories,
    total,
    page,
    keyword,
    status,
    canWrite,
}: {
    articles: Article[];
    categories: Category[];
    total: number;
    page: number;
    keyword: string;
    status: string;
    canWrite: boolean;
}) {
    const router = useRouter();
    const { t } = useAdminLanguage();
    const [search, setSearch] = useState(keyword),
        [filter, setFilter] = useState(status);
    const query = (nextPage: number) =>
        new URLSearchParams({
            page: String(nextPage),
            keyword: search,
            ...(filter ? { status: filter } : {}),
        });
    return (
        <div className="max-w-6xl">
            <div className="flex flex-wrap items-start justify-between gap-5">
                <div>
                    <h1 className="text-3xl font-bold">{t("content.title.text")}</h1>
                    <p className="mt-2 text-muted-foreground">
                        {t("content.subtitle.text")}
                    </p>
                </div>
                {canWrite && (
                    <Button asChild>
                        <Link href="/content/new">{t("content.create.action")}</Link>
                    </Button>
                )}
            </div>
            <form
                className="my-7 flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                    e.preventDefault();
                    router.push("/content?" + query(1));
                }}
            >
                <div className="w-full sm:w-72">
                    <Label htmlFor="search">{t("content.search.label")}</Label>
                    <Input
                        id="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={t("content.search.placeholder")}
                    />
                </div>
                <div className="w-36">
                    <Label htmlFor="status">{t("content.status.label")}</Label>
                    <Select
                        id="status"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                    >
                        <option value="">{t("content.status.all")}</option>
                        <option value="draft">{t("content.status.draft")}</option>
                        <option value="published">{t("content.status.published")}</option>
                        <option value="archived">{t("content.status.archived")}</option>
                    </Select>
                </div>
                <Button type="submit" variant="outline">
                    {t("content.status.filter")}
                </Button>
            </form>
            <Card className="overflow-hidden">
                {articles.length ? (
                    <div className="overflow-x-auto">
                        <Table>
                            <thead>
                                <tr>
                                    <th>{t("content.table.title")}</th>
                                    <th>{t("content.table.category")}</th>
                                    <th>{t("content.table.status")}</th>
                                    <th>
                                        <span className="sr-only">{t("content.table.actions")}</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {articles.map((article) => (
                                    <tr key={article.id}>
                                        <td className="min-w-44 max-w-lg">
                                            <Link
                                                href={`/content/${article.id}`}
                                                className="line-clamp-2 font-semibold hover:underline"
                                            >
                                                {article.currentVersion.title}
                                            </Link>
                                            <p className="mt-1 text-xs text-muted-foreground">
                                                /
                                                {article.currentVersion
                                                    .publicationMeta.slug ||
                                                    t("content.row.nourl")}
                                            </p>
                                        </td>
                                        <td>
                                            {categories.find(
                                                (c) =>
                                                    Number(c.id) ===
                                                    Number(
                                                        article.currentVersion
                                                            .publicationMeta
                                                            .categoryId,
                                                    ),
                                            )?.name || t("content.row.unsorted")}
                                        </td>
                                        <td>
                                            <Badge
                                                tone={
                                                    article.status ===
                                                    "published"
                                                        ? "positive"
                                                        : "neutral"
                                                }
                                            >
                                                {article.status === "published"
                                                    ? t("content.status.published")
                                                    : article.status === "archived"
                                                    ? t("content.status.archived")
                                                    : t("content.status.draft")}
                                            </Badge>
                                            {article.status === "published" &&
                                                Number(
                                                    article.currentVersionId,
                                                ) !==
                                                    Number(
                                                        article.publishedVersionId,
                                                    ) && (
                                                    <p className="mt-1 whitespace-nowrap text-xs text-muted-foreground">
                                                        {t("content.row.pending")}
                                                    </p>
                                                )}
                                        </td>
                                        <td>
                                            <Button
                                                asChild
                                                variant="ghost"
                                                size="sm"
                                            >
                                                <Link
                                                    href={`/content/${article.id}`}
                                                >
                                                    {canWrite ? t("content.row.edit") : t("content.row.preview")}
                                                </Link>
                                            </Button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </Table>
                    </div>
                ) : (
                    <div className="px-6 py-16 text-center">
                        <h2 className="font-semibold">{t("content.empty.title")}</h2>
                        <p className="mt-2 text-sm text-muted-foreground">
                            {t("content.empty.hint")}
                        </p>
                    </div>
                )}
                <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-4 text-sm">
                    <span className="text-muted-foreground">
                        {t("content.pager.summary", { total, page })}
                    </span>
                    <div className="flex gap-2">
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={page <= 1}
                            onClick={() =>
                                router.push("/content?" + query(page - 1))
                            }
                        >
                            {t("content.pager.previous")}
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={page * 20 >= total}
                            onClick={() =>
                                router.push("/content?" + query(page + 1))
                            }
                        >
                            {t("content.pager.next")}
                        </Button>
                    </div>
                </div>
            </Card>
        </div>
    );
}
