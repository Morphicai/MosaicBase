import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { Metadata } from "next";
import { Plus } from "lucide-react";
import { DataTable, DemoBadge, LegacyNote, PendingCard } from "@/components/demo-core";



import { demoForms } from "@/lib/demo-data";

export const metadata: Metadata = { title: "收集" };

export default function DemoCollect() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3"><h2 className="text-2xl font-semibold tracking-tight">表单</h2><DemoBadge /></div>
          <p className="text-sm text-muted-foreground">表单定义、填报数据、公开填报页的单一入口。</p>
        </div>
        <Button><Plus className="size-4" />新建表单</Button>
      </div>
      <LegacyNote from="/form + /f/:slug" coverage="公共填报页预览（链接/二维码/开关）并入；数据预览按 schema 渲染" />
      <DataTable head={["表单", "链接", "填报数", "状态", "最近", ""]}>
        {demoForms.map(f => (
          <TableRow key={f.slug}>
            <TableCell className="py-3.5"><span className="font-medium">{f.name}</span></TableCell>
            <TableCell><code className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">/f/{f.slug}</code></TableCell>
            <TableCell className="tabular-nums">{f.responses}</TableCell>
            <TableCell><Badge variant={f.state === "启用" ? "default" : "secondary"}>{f.state}</Badge></TableCell>
            <TableCell className="text-xs text-muted-foreground">{f.lastAt}</TableCell>
            <TableCell className="text-right text-sm text-muted-foreground">字段 · 数据 · 预览</TableCell>
          </TableRow>
        ))}
      </DataTable>
      <div className="grid gap-4 lg:grid-cols-2">
        <section id="collections" className="scroll-mt-20">
          <PendingCard title="数据集合" detail="schema 驱动的无代码 CRUD；字段编辑器与数据浏览沿用资料列表 pattern，超首版范围。" />
        </section>
        <section id="shortlinks" className="scroll-mt-20">
          <PendingCard title="短链与 ShortToken" detail="内容短链配置与跨来源短链合页；归属 M6 平台运维批次，首版后实施。" />
        </section>
      </div>
    </div>
  );
}
