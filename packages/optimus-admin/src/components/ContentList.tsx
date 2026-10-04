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
                    <h1 className="text-3xl font-bold">内容</h1>
                    <p className="mt-2 text-muted-foreground">
                        从草稿到发布，管理每一篇文章。
                    </p>
                </div>
                {canWrite && (
                    <Button asChild>
                        <Link href="/content/new">新建文章</Link>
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
                    <Label htmlFor="search">搜索标题或正文</Label>
                    <Input
                        id="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="输入关键词"
                    />
                </div>
                <div className="w-36">
                    <Label htmlFor="status">发布状态</Label>
                    <Select
                        id="status"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                    >
                        <option value="">全部</option>
                        <option value="draft">草稿</option>
                        <option value="published">已发布</option>
                        <option value="archived">已撤下</option>
                    </Select>
                </div>
                <Button type="submit" variant="outline">
                    筛选
                </Button>
            </form>
            <Card className="overflow-hidden">
                {articles.length ? (
                    <div className="overflow-x-auto">
                        <Table>
                            <thead>
                                <tr>
                                    <th>标题</th>
                                    <th>分类</th>
                                    <th>状态</th>
                                    <th>
                                        <span className="sr-only">操作</span>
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
                                                    "尚未设置网址"}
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
                                            )?.name || "未分类"}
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
                                                    ? "已发布"
                                                    : article.status ===
                                                      "archived"
                                                    ? "已撤下"
                                                    : "草稿"}
                                            </Badge>
                                            {article.status === "published" &&
                                                Number(
                                                    article.currentVersionId,
                                                ) !==
                                                    Number(
                                                        article.publishedVersionId,
                                                    ) && (
                                                    <p className="mt-1 whitespace-nowrap text-xs text-muted-foreground">
                                                        有未发布修改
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
                                                    {canWrite ? "编辑" : "预览"}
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
                        <h2 className="font-semibold">没有匹配的文章</h2>
                        <p className="mt-2 text-sm text-muted-foreground">
                            调整筛选条件，或从一篇新草稿开始。
                        </p>
                    </div>
                )}
                <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-4 text-sm">
                    <span className="text-muted-foreground">
                        共 {total} 篇 · 第 {page} 页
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
                            上一页
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={page * 20 >= total}
                            onClick={() =>
                                router.push("/content?" + query(page + 1))
                            }
                        >
                            下一页
                        </Button>
                    </div>
                </div>
            </Card>
        </div>
    );
}
