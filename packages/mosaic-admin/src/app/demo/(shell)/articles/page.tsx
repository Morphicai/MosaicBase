import { Metadata } from "next";
import Link from "next/link";
import { ChevronDown, Columns3, PenLine, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TableCell, TableRow } from "@/components/ui/table";
import { DataTable, DemoBadge, LegacyNote } from "@/components/demo-core";
import { demoArticles } from "@/lib/demo-data";

export const metadata: Metadata = { title: "文章" };

const statusLabel = { published: "已发布", draft: "草稿", archived: "已归档" } as const;
const translationLabel = { both: "双语言", "missing-en": "缺英文", "missing-zh": "缺中文" } as const;

export default function DemoArticles() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">文章</h2>
          <DemoBadge />
        </div>
        <Button asChild><Link href="/demo/articles/editor"><Plus className="size-4" />新建文章</Link></Button>
      </div>
      <p className="text-sm text-muted-foreground">按语言与译文状态管理；news/activity 并入分类筛选，不再单独开页。</p>
      <LegacyNote from="/articles + /articles/news + /articles/activity" coverage="列表合并；新增「译文」列与语言筛选" />

      <div className="flex items-center gap-2">
        <Input placeholder="标题 / slug／分类" className="h-9 w-full max-w-xs" aria-label="搜索" />
        <Select defaultValue="">
          <SelectTrigger className="h-9 w-32" aria-label="状态"><SelectValue placeholder="全部状态" /></SelectTrigger>
          <SelectContent><SelectItem value="">全部状态</SelectItem><SelectItem value="published">已发布</SelectItem><SelectItem value="draft">草稿</SelectItem><SelectItem value="archived">已归档</SelectItem></SelectContent>
        </Select>
        <Select defaultValue="">
          <SelectTrigger className="h-9 w-32" aria-label="语言"><SelectValue placeholder="全部语言" /></SelectTrigger>
          <SelectContent><SelectItem value="">全部语言</SelectItem><SelectItem value="zh-CN">中文</SelectItem><SelectItem value="en-US">English</SelectItem></SelectContent>
        </Select>
        <Select defaultValue="">
          <SelectTrigger className="h-9 w-32" aria-label="分类"><SelectValue placeholder="全部分类" /></SelectTrigger>
          <SelectContent><SelectItem value="">全部分类</SelectItem><SelectItem value="tech">技术笔记</SelectItem><SelectItem value="product">产品更新</SelectItem><SelectItem value="deployment">部署</SelectItem></SelectContent>
        </Select>
        <Button type="submit" size="sm">筛选</Button>
        <div className="ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gap-1.5"><Columns3 className="size-3.5" />列<ChevronDown className="size-3.5" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>显示列</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem>标题</DropdownMenuItem>
              <DropdownMenuItem>译文</DropdownMenuItem>
              <DropdownMenuItem>状态</DropdownMenuItem>
              <DropdownMenuItem>分类</DropdownMenuItem>
              <DropdownMenuItem>更新</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <DataTable head={["标题", "语言", "译文", "状态", "分类", "更新", ""]}>
        {demoArticles.map(a => (
          <TableRow key={a.id}>
            <TableCell className="max-w-64 py-3">
              <p className="truncate font-medium">{a.title}</p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">/{a.slug}</p>
            </TableCell>
            <TableCell className="text-muted-foreground">{a.language === "zh-CN" ? "中文" : "English"}</TableCell>
            <TableCell><Badge variant={a.translation === "both" ? "outline" : "secondary"}>{translationLabel[a.translation]}</Badge></TableCell>
            <TableCell><Badge variant={a.status === "published" ? "default" : a.status === "draft" ? "secondary" : "outline"}>{statusLabel[a.status]}</Badge></TableCell>
            <TableCell className="text-muted-foreground">{a.category}</TableCell>
            <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{a.updated}</TableCell>
            <TableCell className="text-right">
              <div className="flex justify-end gap-1">
                <Button size="icon" variant="ghost" aria-label={`编辑 ${a.title}`} asChild><Link href="/demo/articles/editor"><PenLine className="size-4" /></Link></Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </DataTable>

      <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>共 11 篇 · 1 – 10</span>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" disabled>上一页</Button>
          <Button size="sm" variant="outline" aria-current="page" className="pointer-events-none border-primary/40 text-primary">1</Button>
          <Button size="sm" variant="outline">2</Button>
          <Button size="sm" variant="outline">下一页</Button>
        </div>
      </div>
    </div>
  );
}
