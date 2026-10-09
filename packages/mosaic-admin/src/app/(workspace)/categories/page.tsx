import Link from "next/link";
import { redirect } from "next/navigation";
import { matches } from "@optimus/permission";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { DataTable } from "@/components/demo-core";
import { CategoryFormDialog, DeleteCategoryDialog } from "@/components/category-dialogs";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { categoryTree, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";

export const metadata = { title: "分类" };

function flatten(items: any[], parentId = 0, depth = 0): any[] {
  const rows: any[] = [];
  for (const it of items) {
    if ((it.parentId ?? 0) === parentId) {
      rows.push({ ...it, depth });
      if (it.children?.length) rows.push(...flatten(it.children, it.id, depth + 1));
    }
  }
  return rows;
}

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry, input] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:content:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const nameFilter = typeof input.name === "string" ? input.name : undefined;
  let page;
  try {
    page = await categoryTree((await sessionToken())!, nameFilter);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/categories" />;
  }

  const rows = flatten(page.items);
  const canWrite = entry.user.perms.some(p => matches(p, "platform:content:write"));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">{t.categories || "分类"}</h2>
          <p className="text-sm text-muted-foreground">分类配置影响文章编辑行为；真实数据 — 当前共 {page.total} 个分类。</p>
        </div>
        {canWrite && <CategoryFormDialog mode="create" flat={rows} canWrite={canWrite} />}
      </div>

      <form action="/categories" method="get" className="flex items-center gap-2">
        <Input name="name" placeholder="按名称或标识搜索" defaultValue={nameFilter || ""} className="h-9 w-full max-w-xs" aria-label="搜索分类" />
        <Button type="submit" size="sm">筛选</Button>
        {nameFilter && <Link href="/categories" className="text-sm text-muted-foreground hover:underline">清除</Link>}
      </form>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/20 px-6 py-16 text-center">
          <p className="text-sm font-medium">暂无分类</p>
          <p className="mt-1 text-xs text-muted-foreground">调整搜索条件，或点击右上角「新建分类」创建第一条。</p>
        </div>
      ) : (
        <DataTable head={["分类", "标识", "父级", "封面上限", "版本上限", "排序", "内置", ""]}>
          {rows.map((c: any) => (
            <TableRow key={c.id}>
              <TableCell className="py-3">
                <span style={{ paddingLeft: (c.depth || 0) * 18 + "px" }} className="font-medium">{c.name}</span>
              </TableCell>
              <TableCell className="text-xs text-muted-foreground">{c.code}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{c.parentId ? rows.find(r => r.id === c.parentId)?.name || "#" + c.parentId : "—"}</TableCell>
              <TableCell className="text-muted-foreground">{c.config?.maxCoverImages ?? "—"}</TableCell>
              <TableCell className="text-muted-foreground">{c.config?.maxVersions ?? "—"}</TableCell>
              <TableCell className="tabular-nums">{c.sortWeight ?? 0}</TableCell>
              <TableCell>{c.isBuiltIn ? <Badge variant="outline">内置</Badge> : null}</TableCell>
              <TableCell className="text-right">
                <div className="flex items-center justify-end gap-0.5">
                  <CategoryFormDialog mode="edit" category={c} flat={rows} canWrite={canWrite} />
                  <DeleteCategoryDialog category={c} canWrite={canWrite} />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </DataTable>
      )}
    </div>
  );
}
