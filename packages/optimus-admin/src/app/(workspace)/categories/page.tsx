import { cookies } from "next/headers";
import { canAny } from "@optimus/permission";
import { Notice } from "@optimus/design-system";
import { COOKIE, core, requireSession } from "../../../lib/core";
import type { Category } from "../../../lib/content";
import CategoryManager from "../../../components/CategoryManager";
export default async function CategoriesPage() {
    const { codes } = await requireSession();
    if (!canAny({ type: "admin", codes }, ["platform:content:read"])) return <Notice role="alert">无权限：需要内容读取权限</Notice>;
    const result = await core<{ categories: Category[] }>("/category?tree=false&limit=100", (await cookies()).get(COOKIE)?.value);
    if (result.code !== 200) throw Error("分类读取失败");
    return <CategoryManager initial={result.data.categories} canWrite={canAny({ type: "admin", codes }, ["platform:content:write"])} />;
}
