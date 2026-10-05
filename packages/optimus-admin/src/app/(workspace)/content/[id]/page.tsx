import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { canAny } from "@optimus/permission";
import { Notice } from "@optimus/design-system";
import { COOKIE, core, requireSession } from "../../../../lib/core";
import type { Article, Category } from "../../../../lib/content";
import ArticleEditor from "../../../../components/ArticleEditor";
export default async function EditPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ language?: string; translationGroup?: string }> }) {
    const { id } = await params;
    // 「新增译文」入口把目标语言与译文组带在查询串上；只在新建时生效。
    const { language, translationGroup } = await searchParams;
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
    // 语言取值只能来自站点配置声明的启用语言，界面不自己维护一份列表。
    const site = await core<{ enabledLanguages: string[]; defaultLanguage: string }>("/site", token);
    const languages = site.code === 200 ? site.data.enabledLanguages : [];
    const defaultLanguage = site.code === 200 ? site.data.defaultLanguage : "zh-CN";
    // key 带上语言与译文组：切换「新增译文」目标时必须重建表单状态，
    // 否则上一份草稿的内容会残留到新译文里。
    return <ArticleEditor key={`${id}:${language ?? ""}:${translationGroup ?? ""}`} article={article} categories={categories.data.categories} languages={languages} defaultLanguage={defaultLanguage} initialLanguage={language} initialTranslationGroup={translationGroup} canWrite={can("platform:content:write")} canReadMedia={can("platform:file:read")} canWriteMedia={can("platform:file:write")} />;
}
