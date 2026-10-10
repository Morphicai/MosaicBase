"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Activity, Loader2, Power, PowerOff } from "lucide-react";
import type { AuthConnectionRow, AuthControlSummary } from "@/lib/contracts";

type Props = {
  summary: AuthControlSummary;
  canWrite: boolean;
};

type PendingToggle = {
  row: AuthConnectionRow;
  next: boolean;
} | null;

type CheckResult = {
  configuration?: string;
  signIn?: string;
  reasonCode?: string | null;
  message?: string;
};

export function AuthProvidersManager({ summary, canWrite }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [toggleDialog, setToggleDialog] = useState<PendingToggle>(null);
  const [sessionAction, setSessionAction] = useState<"pause" | "revoke">("pause");
  const [checkResults, setCheckResults] = useState<Record<string, { loading: boolean; result?: CheckResult; error?: string }>>({});

  const connections = summary.connections;

  async function request(url: string, options: RequestInit = {}, kind: string) {
    setError(""); setNotice("");
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `${kind} failed`);
    return payload;
  }

  function startToggle(row: AuthConnectionRow) {
    setToggleDialog({ row, next: !row.enabled });
    setSessionAction("pause");
    setError(""); setNotice("");
  }

  async function confirmToggle() {
    if (!toggleDialog) return;
    const { row, next } = toggleDialog;
    setPending(row.connectionKey); setError("");
    try {
      await request(`/api/auth-providers/${encodeURIComponent(row.connectionKey)}/status`, {
        method: "POST",
        body: JSON.stringify({ enabled: next, sessionAction }),
      }, "status");
      setToggleDialog(null);
      setNotice(next ? "已启用" : "已停用");
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "操作失败"); }
    finally { setPending(null); }
  }

  async function runCheck(row: AuthConnectionRow) {
    const key = row.connectionKey;
    setCheckResults(prev => ({ ...prev, [key]: { loading: true } }));
    try {
      const response = await fetch(`/api/auth-providers/${encodeURIComponent(key)}/check`, { method: "POST" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || payload.error || "检测失败");
      setCheckResults(prev => ({ ...prev, [key]: { loading: false, result: payload as CheckResult } }));
    } catch (error) {
      setCheckResults(prev => ({ ...prev, [key]: { loading: false, error: error instanceof Error ? error.message : "检测失败" } }));
    }
  }

  function renderCheckBanner(key: string) {
    const entry = checkResults[key];
    if (!entry) return null;
    if (entry.loading) {
      return (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />检测中…
        </p>
      );
    }
    if (entry.error) {
      return <p role="alert" className="text-xs text-destructive">检测失败：{entry.error}</p>;
    }
    const result = entry.result;
    if (!result) return null;
    const ok = result.configuration === "passed";
    const signIn = result.signIn === "passed" ? "登录可用"
      : result.signIn === "pending" ? "登录待测试"
      : "登录不可用";
    return (
      <p role="status" className={"text-xs " + (ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")}>
        {ok ? "配置正常" : "配置异常"} · {signIn}
        {result.reasonCode ? ` · ${result.reasonCode}` : ""}
        {result.message ? ` · ${result.message}` : ""}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-lg">认证来源</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}

          <div className="rounded-md border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Key</TableHead>
                  <TableHead>显示名</TableHead>
                  <TableHead>驱动 / 方式</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>秘密</TableHead>
                  <TableHead>Realms</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {connections.length === 0 ? (
                  <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">暂无认证来源</TableCell></TableRow>
                ) : connections.map((row) => {
                  const key = row.connectionKey;
                  return (
                    <TableRow key={key}>
                      <TableCell className="font-mono text-xs">{key}</TableCell>
                      <TableCell className="font-medium">
                        {row.displayName || key}
                        <div className="mt-1">{renderCheckBanner(key)}</div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {row.driverKey || "-"}
                        {row.methodKind ? ` / ${row.methodKind}` : ""}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {row.enabled
                            ? <Badge variant="default" className="bg-emerald-500/20 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">启用</Badge>
                            : <Badge variant="secondary" className="text-destructive">停用</Badge>}
                          {row.archived && <Badge variant="outline">已归档</Badge>}
                        </div>
                      </TableCell>
                      <TableCell>
                        {row.hasSecret
                          ? <Badge variant="default" className="bg-emerald-500/20 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">已配置</Badge>
                          : <Badge variant="secondary">未配置</Badge>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {row.realmKeys && row.realmKeys.length > 0 ? row.realmKeys.join(", ") : "-"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex gap-1">
                          <Button variant="ghost" size="sm" onClick={() => runCheck(row)} disabled={pending !== null || checkResults[key]?.loading} title="检测">
                            {checkResults[key]?.loading ? <Loader2 className="size-4 animate-spin" /> : <Activity className="size-4" />}
                          </Button>
                          {canWrite && !row.archived && (row.enabled ? (
                            <Button variant="ghost" size="sm" onClick={() => startToggle(row)} disabled={pending !== null} title="停用">
                              <PowerOff className="size-4 text-destructive" />
                            </Button>
                          ) : (
                            <Button variant="ghost" size="sm" onClick={() => startToggle(row)} disabled={pending !== null} title="启用">
                              <Power className="size-4" />
                            </Button>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">「检测」调用后端试运行当前连接配置；秘密值不会回显。</p>
        </CardContent>
      </Card>

      <Dialog open={!!toggleDialog} onOpenChange={(open) => !open && setToggleDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{toggleDialog?.next ? "启用" : "停用"}认证来源</DialogTitle>
            <DialogDescription>
              {toggleDialog?.next
                ? `启用「${toggleDialog?.row.displayName || toggleDialog?.row.connectionKey}」后，与之绑定的 Realm 将可以使用该方式登录。`
                : `停用「${toggleDialog?.row.displayName || toggleDialog?.row.connectionKey}」后，需要会话「暂停」或「吊销」。`}
            </DialogDescription>
          </DialogHeader>
          {toggleDialog && !toggleDialog.next && (
            <div className="space-y-2">
              <Label className="text-xs">停用后的会话处理</Label>
              <div className="space-y-2">
                <label className="flex items-start gap-2 rounded-md border p-3 text-sm cursor-pointer">
                  <input type="radio" name="sessionAction" className="mt-1" checked={sessionAction === "pause"} onChange={() => setSessionAction("pause")} disabled={pending !== null} />
                  <span>
                    <span className="block font-medium">暂停会话</span>
                    <span className="block text-xs text-muted-foreground">保持已建立的会话凭据，但停用期间不允许新登录；重新启用即可恢复。</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 rounded-md border p-3 text-sm cursor-pointer">
                  <input type="radio" name="sessionAction" className="mt-1" checked={sessionAction === "revoke"} onChange={() => setSessionAction("revoke")} disabled={pending !== null} />
                  <span>
                    <span className="block font-medium">吊销会话</span>
                    <span className="block text-xs text-muted-foreground">立即吊销该来源下的所有会话，用户需在下一次访问时重新登录。</span>
                  </span>
                </label>
              </div>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setToggleDialog(null)}>取消</Button>
            <Button onClick={confirmToggle} disabled={pending !== null} variant={toggleDialog?.next ? "default" : "destructive"}>
              {pending === toggleDialog?.row.connectionKey && <Loader2 className="size-4 animate-spin" />}
              确认{toggleDialog?.next ? "启用" : "停用"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
