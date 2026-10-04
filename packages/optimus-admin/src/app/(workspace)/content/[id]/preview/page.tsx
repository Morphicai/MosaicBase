import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import Link from "next/link";
import { canAny } from "@optimus/permission";
import { Badge, Notice } from "@optimus/design-system";
import { COOKIE, gateway, requireSession } from "../../../../../lib/core";
import type { Article } from "../../../../../lib/content";
export default async function PreviewPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!/^\d+$/.test(id)) notFound();
    const { codes } = await requireSession();
    if (!canAny({ type: "admin", codes }, ["platform:content:read"])) return <Notice role="alert">无权限：需要内容读取权限</Notice>;
    const response = await fetch(gateway() + "/api/article/" + id, { headers: { Authorization: "Bearer " + (await cookies()).get(COOKIE)?.value }, cache: "no-store" });
    if (response.status === 404) notFound();
    if (!response.ok) throw Error("预览读取失败");
    const article: Article = (await response.json()).data;
    return <div className="mx-auto max-w-3xl"><div className="mb-8 flex items-center justify-between"><Link href={`/content/${id}`} className="text-sm text-muted-foreground">← 返回编辑</Link><Badge>授权预览 · 版本 {article.currentVersion.versionNumber}</Badge></div><h1 className="font-editorial text-4xl font-medium leading-tight">{article.currentVersion.title}</h1><p className="my-6 text-lg text-muted-foreground">{article.currentVersion.summary}</p>{article.currentVersion.coverImages?.map(url => <img key={url} src={url} alt={article.currentVersion.title} className="my-6 w-full rounded-lg" />)}<article className="article-prose" dangerouslySetInnerHTML={{ __html: article.currentVersion.content }} /></div>;
}
