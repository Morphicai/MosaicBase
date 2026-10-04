import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { canAny } from "@optimus/permission";
import { Notice } from "@optimus/design-system";
import { COOKIE, core, requireSession } from "../../../../lib/core";
import type { Article, Category } from "../../../../lib/content";
import ArticleEditor from "../../../../components/ArticleEditor";
export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (id !== "new" && !/^\d+$/.test(id)) notFound();
    const { codes } = await requireSession();
    const can = (code: string) => canAny({ type: "admin", codes }, [code]);
    if (!can("platform:content:read") || (id === "new" && !can("platform:content:write"))) return <Notice role="alert">无权限：需要对应的内容权限</Notice>;
    const token = (await cookies()).get(COOKIE)?.value;
    let article: Article | undefined;
    if (id !== "new") {
        const response = await fetch((await import("../../../../lib/core")).gateway() + "/api/article/" + id, { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        if (response.status === 404) notFound();
        if (!response.ok) throw Error("文章读取失败");
        article = (await response.json()).data;
    }
    const categories = await core<{ categories: Category[] }>("/category?tree=false&limit=100", token);
    if (categories.code !== 200) throw Error("分类读取失败");
    return <ArticleEditor key={id} article={article} categories={categories.data.categories} canWrite={can("platform:content:write")} canReadMedia={can("platform:file:read")} canWriteMedia={can("platform:file:write")} />;
}
