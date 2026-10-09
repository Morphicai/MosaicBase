import { Metadata } from "next";
import { Save } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableCell, TableRow } from "@/components/ui/table";
import { DataTable, DemoBadge, LegacyNote } from "@/components/demo-core";
import { demoResources } from "@/lib/demo-data";

export const metadata: Metadata = { title: "角色授权" };

const heldLabel = { none: "不给", read: "只读", full: "读写", partial: "混合" } as const;

export default function DemoRoles() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">角色授权</h2>
          <DemoBadge />
        </div>
        <Button><Save className="size-4" />保存授权</Button>
      </div>
      <p className="text-sm text-muted-foreground">资源目录由后端 grantable-catalog 驱动；三档（不给/只读/读写）直接编辑。</p>
      <LegacyNote from="/sys/user + /sys/role" coverage="用户并入本页左侧选择器；矩阵替代逐项勾选" />
      <div className="grid gap-4 lg:grid-cols-[15rem_1fr]">
        <div className="space-y-4">
          <Card className="p-0">
            <CardContent className="space-y-1 p-3">
              <p className="px-1 pb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">角色</p>
              {["超级管理员", "内容编辑", "读者"].map((r, i) => (
                <button key={r} aria-pressed={i === 1} className={"flex w-full items-center justify-between rounded-md px-3 py-2 text-sm transition-colors " + (i === 1 ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60")}>
                  <span>{r}</span>{i === 1 && <Badge variant="outline">当前</Badge>}
                </button>
              ))}
            </CardContent>
          </Card>
          <Card className="p-0">
            <CardContent className="space-y-1 p-3">
              <p className="px-1 pb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">具备该角色的用户</p>
              {[["编辑-01", "已停用"], ["运营-李", ""], ["客服-王", ""]].map(([n, s]) => (
                <div key={n} className="flex items-center justify-between rounded-md px-3 py-2 text-sm">
                  <span>{n}</span>{s && <Badge variant="secondary">{s}</Badge>}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader className="pb-3"><CardTitle className="flex items-center justify-between text-base">内容编辑 · 资源授权<Badge variant="secondary">草稿</Badge></CardTitle></CardHeader>
          <CardContent className="p-0">
            <DataTable head={["资源", "用途", "当前", "改为"]}>
              {demoResources.map(r => (
                <TableRow key={r.resource}>
                  <TableCell className="py-3"><code className="rounded bg-muted px-1.5 py-0.5 text-xs">{r.resource}</code></TableCell>
                  <TableCell className="max-w-56 text-xs text-muted-foreground">{r.purpose}</TableCell>
                  <TableCell><Badge variant={r.held === "none" ? "secondary" : "outline"}>{heldLabel[r.held]}</Badge></TableCell>
                  <TableCell>
                    <Select defaultValue={r.held}>
                      <SelectTrigger className="h-8 w-24 border-primary/50 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">不给</SelectItem>
                        <SelectItem value="read" disabled={!r.actions.includes("read")}>只读</SelectItem>
                        <SelectItem value="full">读写</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                </TableRow>
              ))}
            </DataTable>
            <p className="px-6 py-3 text-[11px] text-muted-foreground">
              只产生资源实际声明的动作码；「读写」在纯只读资源上退化为「只读」。保存后按操作日志留痕。
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
