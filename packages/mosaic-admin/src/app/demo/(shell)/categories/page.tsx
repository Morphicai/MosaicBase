import { Metadata } from "next";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableCell, TableRow } from "@/components/ui/table";
import { DataTable, DemoBadge, LegacyNote } from "@/components/demo-core";
import { demoCategories } from "@/lib/demo-data";

export const metadata: Metadata = { title: "分类" };

export default function DemoCategories() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">分类</h2>
          <DemoBadge />
        </div>
        <Button><Plus className="size-4" />新建分类</Button>
      </div>
      <p className="text-sm text-muted-foreground">树形结构；每类可限制封面数与保留版本数，编辑器按此约束表单。</p>
      <LegacyNote from="/articles/categories" coverage="保留树形与 config 上限；新增文章数统计；新闻/活动的旧页面由分类筛选承载" />
      <div className="flex items-center gap-2">
        <Input placeholder="分类名称或标识" className="h-9 w-full max-w-xs" aria-label="搜索分类" />
        <Button type="submit" size="sm" variant="outline">搜索</Button>
      </div>
      <DataTable head={["分类", "标识", "文章", "封面上限", "版本上限", "内置", ""]}>
        {demoCategories.map(c => (
          <TableRow key={c.id}>
            <TableCell className="py-3.5">
              <span className="font-medium">{c.parent ? "└ " : ""}{c.name}</span>
              {c.parent && <span className="ml-2 text-xs text-muted-foreground">属于 {c.parent}</span>}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">{c.code}</TableCell>
            <TableCell className="tabular-nums">{c.articles}</TableCell>
            <TableCell className="text-muted-foreground">{c.maxCover} 张</TableCell>
            <TableCell className="text-muted-foreground">{c.maxVersions} 个</TableCell>
            <TableCell>{c.code === "announcements" ? <Badge variant="outline">内置</Badge> : null}</TableCell>
            <TableCell className="text-right text-sm text-muted-foreground">编辑</TableCell>
          </TableRow>
        ))}
      </DataTable>
    </div>
  );
}
