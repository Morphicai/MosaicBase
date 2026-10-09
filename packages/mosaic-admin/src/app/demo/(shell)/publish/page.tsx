import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Metadata } from "next";
import { Eye, Globe2, Undo2 } from "lucide-react";
import { DemoBadge, LegacyNote } from "@/components/demo-core";




export const metadata: Metadata = { title: "发布工作流" };

const steps = [
  { n: 1, title: "编辑", desc: "修改并保存为草稿 v3；不影响对外版本", state: "done" },
  { n: 2, title: "预览", desc: "授权预览链接走真实渲染输入；匿名不可见草稿", state: "current" },
  { n: 3, title: "发布", desc: "发布后匿名访问更新为 v3；60 秒内容生效", state: "todo" },
  { n: 4, title: "撤下", desc: "撤下后匿名 404；保留在草稿可重新发布", state: "todo" },
];

export default function DemoPublish() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <div className="flex items-center gap-3"><h2 className="text-2xl font-semibold tracking-tight">发布工作流</h2><DemoBadge /></div>
        <p className="text-sm text-muted-foreground">A-03 发布隔离链路的演示稿：v1 对外、v2 草稿、授权预览、发布、撤下。</p>
      </div>
      <LegacyNote from="编辑器发布/撤下动作" coverage="聚合工作流状态；授权预览不进入匿名读取与 sitemap；失败保留输入" />
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="space-y-2">
          {steps.map(s => (
            <div key={s.n} className={"flex items-start gap-3 rounded-md border px-4 py-3 " + (s.state === "current" ? "border-primary/50 bg-primary/5" : "bg-muted/20")}>
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full border text-xs">{s.n}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">{s.title}</p>
                  {s.state === "done" && <Badge variant="outline">已完成</Badge>}
                  {s.state === "current" && <Badge>当前</Badge>}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{s.desc}</p>
              </div>
            </div>
          ))}
        </div>
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">预览（真实渲染输入）</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="rounded-md border bg-muted/30 p-4 text-sm leading-relaxed">
              <p className="font-medium">编辑器为什么换 Tiptap（草稿 v3）</p>
              <p className="mt-2 text-muted-foreground">用受控 schema 定义允许的节点与标记，再序列化与 Portal 一致的 HTML；与站点配置共用同一渲染输入。</p>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Globe2 className="size-3.5" />匿名不可见 · 授权链接带过期 token
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" size="sm"><Undo2 className="size-3.5" />放弃草稿</Button>
              <Button variant="outline" size="sm"><Eye className="size-3.5" />打开授权预览</Button>
              <Button size="sm">发布 v3</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
