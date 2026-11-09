import { Metadata } from "next";
import { CircleCheck, CircleOff, PlugZap, RotateCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DemoBadge, LegacyNote } from "@/components/demo-core";
import { demoEmbedServices } from "@/lib/demo-data";

export const metadata: Metadata = { title: "子应用" };

const states = [
  { key: "ok", label: "正常", variant: "default" as const, desc: "嵌入连接正常" },
  { key: "degraded", label: "异常", variant: "destructive" as const, desc: "嵌入失败或 manifest 拉取不到" },
];

export default function DemoEmbed() {
  const ok = demoEmbedServices.filter(s => s.health === "ok");
  const bad = demoEmbedServices.filter(s => s.health !== "ok");
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">子应用</h2>
          <DemoBadge />
        </div>
        <Button size="sm" variant="outline"><RotateCw className="size-3.5" />探测1 轮</Button>
      </div>
      <p className="text-sm text-muted-foreground">目录登记（系统页）之后，嵌入宿主把 token 与 iframe 握手连到子应用；打开嵌槽可见真实管理页。</p>
      <LegacyNote from="/embed/:serviceKey" coverage="宿主、嵌入清单、失败重试合成一页；信任与权限由系统页的目录和角色授权共同决定" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ok.map(s => (
          <Card key={s.key}>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <CircleCheck className="size-4 text-emerald-500" aria-label="正常" />{s.name}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{s.type}</p>
                </div>
                <Badge variant="outline">正常</Badge>
              </div>
              <dl className="space-y-2 text-xs text-muted-foreground">
                <div className="flex justify-between"><dt>握手</dt><dd className="font-mono">{s.note.split(" · ")[0]}</dd></div>
                <div className="flex justify-between"><dt>身份</dt><dd className="font-mono">{s.note.split(" · ")[1]}</dd></div>
                <div className="flex justify-between"><dt>权限</dt><dd className="font-mono">由 introspec 提供</dd></div>
              </dl>
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button size="xs" variant="outline"><PlugZap className="size-3" />嵌入</Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {bad.map(s => (
          <Card key={s.key} className="border-destructive/30">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <CircleOff className="size-4 text-destructive" aria-label="异常" />{s.name}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{s.type}</p>
                </div>
                <Badge variant="destructive">异常</Badge>
              </div>
              <p className="text-xs text-destructive">manifest 拉取失败已超过 15 分钟；manifest 60s 拉取轮次落地后，此卡会自动更新。</p>
              <div className="flex items-center justify-end gap-2">
                <Button size="xs" variant="outline"><RotateCw className="size-3" />立即重试</Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">嵌入宿主（/embed/:key）</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="rounded-md border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
            <span className="font-medium">打开 /demo/embed/marketing 时</span>：
            ①目录返回嵌入 URL 与信任级别；②宿主回调握手 token；③子应用通过 introspect 换取当前管理员；④
            页面在 iframe 中显示，权限码由子应用后端校验，宿主不决定。
          </p>
          <div className="space-y-1.5 text-xs text-muted-foreground">
            <p>· 域名配置使用菜单 token 发送方 origin，配置时需确认目标可信（目录列表的安全确认件）。</p>
            <p>· 失败原因只写进页面状态，不写进 token；拉不到 manifest 时右边按钮是诊断第一选择，不是编辑。</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
