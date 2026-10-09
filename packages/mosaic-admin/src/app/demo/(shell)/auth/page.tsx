import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Metadata } from "next";
import { KeyRound, Lock, Send } from "lucide-react";
import { DemoBadge, LegacyNote } from "@/components/demo-core";





import { demoAuthSources } from "@/lib/demo-data";

export const metadata: Metadata = { title: "认证接入" };

export default function DemoAuth() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3"><h2 className="text-2xl font-semibold tracking-tight">认证接入</h2><DemoBadge /></div>
          <p className="text-sm text-muted-foreground">来源 → 连接 → 凭据 → 发布；凭据密写，不回显秘密值。</p>
        </div>
      </div>
      <LegacyNote from="/auth-console + providers/*" coverage="面板注册协议保留；四个面板用 shadcn 重实现；PublishDrawer 改为右侧 Sheet" />
      <div className="grid gap-4 lg:grid-cols-[15rem_1fr]">
        <div className="space-y-2">
          {demoAuthSources.map((s, i) => (
            <button key={s.kind} aria-pressed={i === 0} className={"flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2.5 text-left text-sm transition-colors " + (i === 0 ? "border-primary/40 bg-muted/30" : "border-border bg-muted/20 hover:bg-muted/30")}>
              <div className="min-w-0">
                <p className="truncate font-medium">{s.name}</p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{s.panel}</p>
              </div>
              <Badge variant={s.state === "已发布" ? "default" : "secondary"}>{s.state}</Badge>
            </button>
          ))}
          <Button variant="outline" className="w-full"><KeyRound className="size-4" />新增来源</Button>
        </div>
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center justify-between">Supabase<Badge>已发布</Badge></CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Project URL</Label><Input defaultValue="https://demo.supabase.co" /></div>
              <div className="space-y-1.5"><Label>Anon key</Label><Input type="password" defaultValue="demo-anon-key" /></div>
            </div>
            <div className="space-y-1.5"><Label>回调白名单</Label><Input defaultValue="http://localhost:8086/api/auth/callback" /></div>
            <div className="flex items-start gap-2 rounded-md border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-3.5 shrink-0" />
              Anon key 保存后不再回显。需要更换时输入新值，离开此项保持原值不变。
            </div>
            <div className="flex items-center justify-between rounded-md border bg-muted/20 px-4 py-3">
              <div>
                <p className="text-sm font-medium">发布</p>
                <p className="text-xs text-muted-foreground">草稿 → 发布后前台切换为该配置；失败不阻断登录。</p>
              </div>
              <Button size="sm"><Send className="size-3.5" />发布</Button>
            </div>
          </CardContent>
        </Card>
      </div>
      <Card className="border-dashed">
        <CardContent className="p-4 text-xs leading-relaxed text-muted-foreground">
          其他三个面板（Better Auth / Auth0 OIDC / 用户名密码）按同一「来源 → 连接 → 凭据 → 发布」骨架重实现；
          字段集合沿用现认证的 panel-registry 约定，不重新设计协议。
        </CardContent>
      </Card>
    </div>
  );
}
