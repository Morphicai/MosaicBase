import { cookies } from "next/headers";
import { canAny } from "@optimus/permission";
import { Badge, Card, Notice, Table } from "@optimus/design-system";
import { COOKIE, core, requireSession } from "../../../lib/core";
interface Article {
    id: number;
    currentVersion: { title: string };
    status: string;
    category?: { name: string };
}
export default async function ContentPage() {
    const { user, codes } = await requireSession();
    if (!canAny({ type: "admin", codes }, ["platform:content:read"]))
        return <Notice role="alert">无权限：需要 platform:content:read</Notice>;
    const token = (await cookies()).get(COOKIE)?.value;
    const result = await core<{ items: Article[]; total: number }>(
        "/article?page=1&pageSize=20",
        token,
    );
    if (result.code !== 200) throw Error("Content request failed");
    const articles = result.data.items;
    return (
        <div className="max-w-6xl">
            <h1 className="text-3xl font-bold">内容</h1>
            <p className="mt-3 text-muted-foreground">查看文章及其发布状态。</p>
            <Card className="mt-8 overflow-hidden">
                {articles.length ? (
                    <Table>
                        <thead>
                            <tr>
                                <th scope="col">标题</th>
                                <th scope="col">分类</th>
                                <th scope="col">状态</th>
                            </tr>
                        </thead>
                        <tbody>
                            {articles.map((article) => (
                                <tr key={article.id}>
                                    <td className="max-w-lg">
                                        <p className="line-clamp-2 font-semibold">
                                            {article.currentVersion.title}
                                        </p>
                                    </td>
                                    <td>
                                        {article.category?.name || "未分类"}
                                    </td>
                                    <td>
                                        <Badge
                                            tone={
                                                article.status === "published"
                                                    ? "positive"
                                                    : "neutral"
                                            }
                                        >
                                            {article.status === "published"
                                                ? "已发布"
                                                : article.status === "archived"
                                                ? "已撤下"
                                                : "草稿"}
                                        </Badge>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </Table>
                ) : (
                    <div className="px-6 py-16 text-center">
                        <h2 className="font-semibold">内容列表为空</h2>
                        <p className="mt-2 text-sm text-muted-foreground">
                            新建内容后，会在这里显示。
                        </p>
                    </div>
                )}
                <p className="border-t border-border px-5 py-4 text-xs text-muted-foreground">
                    共 {result.data.total} 篇内容
                </p>
            </Card>
        </div>
    );
}
