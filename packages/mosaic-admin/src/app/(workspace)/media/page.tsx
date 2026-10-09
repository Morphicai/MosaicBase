import { redirect } from "next/navigation";
import { matches } from "@optimus/permission";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable } from "@/components/demo-core";
import { MediaGrid, MediaUpload } from "@/components/media-picker";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { mediaList, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import type { MediaPage } from "@/lib/contracts";

export const metadata = { title: "媒体库" };

export default async function MediaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry, input] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:file:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const q = new URLSearchParams(Object.entries(input).flatMap(([k, v]) => typeof v === "string" ? [[k, v]] : []));
  let page: MediaPage;
  try { page = await mediaList((await sessionToken())!, q); }
  catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={"/media?" + q} />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:file:write"));
  const keyword = q.get("keyword") || "";
  const accessType = q.get("accessType") || "";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">媒体库</h2>
          <p className="text-sm text-muted-foreground">上传与文章/站点配置共用的文件；真实数据 — 当前共 {page.total} 个文件。</p>
        </div>
        <MediaUpload canWrite={canWrite} />
      </div>

      <form action="/media" method="get" className="flex flex-wrap items-center gap-2">
        <Input name="keyword" placeholder="搜索文件名" defaultValue={keyword} className="h-9 w-full max-w-xs" aria-label="搜索媒体" />
        <Select name="accessType" defaultValue={accessType || "all"}>
          <SelectTrigger className="h-9 w-32" aria-label="访问类型"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部</SelectItem>
            <SelectItem value="public">公开</SelectItem>
            <SelectItem value="private">私有</SelectItem>
          </SelectContent>
        </Select>
        <Button type="submit" size="sm">筛选</Button>
        {(keyword || accessType) && <a href="/media" className="text-sm text-muted-foreground hover:underline">清除</a>}
      </form>

      <MediaGrid page={page} canWrite={canWrite} />

      {page.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>共 {page.total} 个文件 · 第 {page.page} / {page.totalPages} 页</span>
          <div className="flex items-center gap-2">
            {page.page > 1 && <Button size="sm" variant="outline" asChild><a href={"/media?" + new URLSearchParams({ ...Object.fromEntries(q.entries()), page: String(page.page - 1) })}>上一页</a></Button>}
            {page.page < page.totalPages && <Button size="sm" variant="outline" asChild><a href={"/media?" + new URLSearchParams({ ...Object.fromEntries(q.entries()), page: String(page.page + 1) })}>下一页</a></Button>}
          </div>
        </div>
      )}
    </div>
  );
}
