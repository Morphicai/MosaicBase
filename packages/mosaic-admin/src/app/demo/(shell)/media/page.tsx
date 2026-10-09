import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Metadata } from "next";
import { Lock, Trash2, Upload } from "lucide-react";
import { DemoBadge, LegacyNote } from "@/components/demo-core";




import { demoMedia } from "@/lib/demo-data";
import type { DemoMedia } from "@/lib/demo-data";

export const metadata: Metadata = { title: "媒体库" };

const colorCls = { sand: "bg-muted/50 dark:bg-muted/10", violet: "bg-muted/50 dark:bg-muted/10", mint: "bg-muted/50 dark:bg-muted/10", slate: "bg-muted/50 dark:bg-muted/10" } as const;

export default function DemoMedia() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3"><h2 className="text-2xl font-semibold tracking-tight">媒体库</h2><DemoBadge /></div>
          <p className="text-sm text-muted-foreground">上传与正文/封面选图共用同一选择器；被引用图片删除前先看清影响。</p>
        </div>
        <Button><Upload className="size-4" />上传</Button>
      </div>
      <LegacyNote from="/files" coverage="列表升级为网格＋引用计数；删除被引用图片改为拦截式确认，展示引用位置" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {demoMedia.map(m => (
          <Card key={m.id} className="overflow-hidden">
            <div className={"flex h-28 items-center justify-center border-b " + colorCls[m.color]}>
              <span className="text-xs font-medium text-muted-foreground">{m.name.split(".").pop()?.toUpperCase()}</span>
            </div>
            <CardContent className="space-y-2 p-3">
              <div className="flex items-center gap-1.5">
                <p className="min-w-0 flex-1 truncate text-xs font-medium">{m.name}</p>
                {m.access === "private" && <Lock className="size-3 shrink-0 text-amber-600 dark:text-amber-400" aria-label="私有" />}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">{m.refs.length ? `${m.refs.length} 处引用` : "未引用"}</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium tabular-nums text-muted-foreground">{m.sizeKB} KB</span>
                  {m.refs.length ? (
                    <Dialog>
                      <DialogTrigger asChild><Button size="icon" variant="ghost" aria-label={`删除 ${m.name}`} className="size-6"><Trash2 className="size-3" /></Button></DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>删除图片</DialogTitle>
                          <DialogDescription>该图片正被以下位置引用，删除后这些位置会显示占位或空白。</DialogDescription>
                        </DialogHeader>
                        <ul className="space-y-2 text-sm">
                          {m.refs.map((r, i) => <li key={i} className="rounded-md border bg-muted/40 px-3 py-2"><span className="font-medium">{r.article}</span><span className="ml-2 text-muted-foreground">{r.where}</span></li>)}
                        </ul>
                        <DialogFooter><Button variant="outline" disabled>仍要删除（需二次确认）</Button></DialogFooter>
                      </DialogContent>
                    </Dialog>
                  ) : (
                    <Button size="icon" variant="ghost" aria-label={`删除 ${m.name}`} className="size-6"><Trash2 className="size-3" /></Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="flex items-start gap-2 text-xs text-muted-foreground">
        <Badge variant="outline">默认存储</Badge>
        <span>首版默认走内置本地文件系统（已由决策 D-04 修订确定）；对象存储只作可选。上传接口与引用检查复用现有 OSS 服务。</span>
      </div>
    </div>
  );
}
