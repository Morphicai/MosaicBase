import { cookies } from "next/headers";
import { canAny } from "@optimus/permission";
import { Notice } from "@optimus/design-system";
import { COOKIE, core, requireSession } from "../../../lib/core";
import ContentList from "../../../components/ContentList";
import type { Article, Category } from "../../../lib/content";

export default async function ContentPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
    const { codes } = await requireSession();
    if (!canAny({ type: "admin", codes }, ["platform:content:read"])) return <Notice role="alert">无权限：需要内容读取权限</Notice>;
    const params = await searchParams;
    const page = Math.max(1, Number(params.page) || 1), keyword = params.keyword || "", status = ["draft", "published", "archived"].includes(params.status) ? params.status : "";
    const token = (await cookies()).get(COOKIE)?.value;
    const [result, categories] = await Promise.all([
        core<{ items: Article[]; total: number }>("/article?" + new URLSearchParams({ page: String(page), pageSize: "20", keyword, ...(status ? { status } : {}) }), token),
        core<{ categories: Category[] }>("/category?tree=false&limit=100", token),
    ]);
    if (result.code !== 200 || categories.code !== 200) throw Error("内容读取失败");
    return <ContentList articles={result.data.items} categories={categories.data.categories} total={result.data.total} page={page} keyword={keyword} status={status} canWrite={canAny({ type: "admin", codes }, ["platform:content:write"])} />;
}
