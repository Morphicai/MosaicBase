"use client";
import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Ban, Eye, Loader2, RefreshCcw, Search, UserCheck } from "lucide-react";
import type { ClientUserPage, ClientUserRow, ClientUserDetail } from "@/lib/contracts";

type Props = {
  initial: ClientUserPage;
  canWrite: boolean;
};

function formatTime(value?: string) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("zh-CN", { hour12: false });
}

export function ClientUsersManager({ initial, canWrite }: Props) {
  const router = useRouter();
  const [form, setForm] = useState({ keyword: "", status: "" });
  const [detail, setDetail] = useState<ClientUserDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const items = initial.items;
  const empty = useMemo(() => items.length === 0, [items]);

  async function request(url: string, options: RequestInit = {}, kind: "status" | "detail" = "status") {
    setError(""); setNotice("");
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `${kind} failed`);
    return payload;
  }

  function query(params: Record<string, string>) {
    const q = new URLSearchParams();
    if (form.keyword.trim()) q.set("keyword", form.keyword.trim());
    if (form.status) q.set("status", form.status);
    for (const [k, v] of Object.entries(params)) q.set(k, v);
    router.push(`/client-users?${q.toString()}`);
  }

  async function setStatus(row: ClientUserRow, next: "active" | "banned") {
    setPending(row.userId + ":status"); setError("");
    try {
      await request(`/api/client-users/${row.userId}`, { method: "PUT", body: JSON.stringify({ status: next }) }, "status");
      setNotice(next === "active" ? "已启用" : "已停用");
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "操作失败"); }
    finally { setPending(null); }
  }

  async function openDetail(row: ClientUserRow) {
    setDetailOpen(true); setDetail(null);
    setPending(row.userId + ":detail"); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/client-users/${row.userId}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || payload.error || "加载详情失败");
      setDetail(payload as ClientUserDetail);
    } catch (error) {
      setError(error instanceof Error ? error.message : "加载详情失败");
      setDetailOpen(false);
    }
    finally { setPending(null); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-lg">C 端用户</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-1 min-w-48 items-center gap-2 border rounded-md px-3 py-1.5 bg-background">
              <Search className="size-4 text-muted-foreground" />
              <input
                value={form.keyword}
                onChange={(e) => setForm({ ...form, keyword: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && query({ page: "1" })}
                placeholder="按昵称/账号/邮箱搜索"
                className="flex-1 bg-transparent text-sm outline-none"
              />
            </div>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}
              className="h-9 rounded-md border bg-background px-3 text-sm">
              <option value="">全部状态</option>
              <option value="active">启用</option>
              <option value="banned">停用</option>
            </select>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => query({ page: "1" })}>
              <RefreshCcw className="size-4" />查询
            </Button>
          </div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}

          <div className="rounded-md border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>用户</TableHead>
                  <TableHead>邮箱</TableHead>
                  <TableHead>注册来源</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>最近登录</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {empty ? (
                  <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">没有匹配数据</TableCell></TableRow>
                ) : items.map((row) => (
                  <TableRow key={row.userId}>
                    <TableCell className="font-medium">
                      {row.nickname || row.username || row.userId}
                      {row.username && row.nickname && <span className="ml-1 text-xs text-muted-foreground">@{row.username}</span>}
                    </TableCell>
                    <TableCell className="max-w-56 truncate">{row.email || "-"}</TableCell>
                    <TableCell><Badge variant="outline">{row.registerSource || "-"}</Badge></TableCell>
                    <TableCell>
                      {row.status === "active"
                        ? <Badge variant="default" className="bg-emerald-500/20 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">启用</Badge>
                        : row.status === "banned"
                          ? <Badge variant="secondary" className="text-destructive">停用</Badge>
                          : <Badge variant="secondary">{row.status}</Badge>}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">{formatTime(row.lastLoginAt)}</TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        <Button variant="ghost" size="sm" onClick={() => openDetail(row)} disabled={pending !== null} title="详情">
                          <Eye className="size-4" />
                        </Button>
                        {canWrite && (row.status === "active" ? (
                          <Button variant="ghost" size="sm" onClick={() => setStatus(row, "banned")} disabled={pending !== null} title="停用">
                            <Ban className="size-4 text-destructive" />
                          </Button>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => setStatus(row, "active")} disabled={pending !== null} title="启用">
                            <UserCheck className="size-4" />
                          </Button>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>共 {initial.total} 条</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={initial.page <= 1} onClick={() => query({ page: String(initial.page - 1) })}>上一页</Button>
              <Button variant="outline" size="sm" disabled={items.length < initial.pageSize} onClick={() => query({ page: String(initial.page + 1) })}>下一页</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={detailOpen} onOpenChange={(open) => { setDetailOpen(open); if (!open) setDetail(null); }}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>用户详情</DialogTitle>
            <DialogDescription>包含基本资料与已认证的外部身份。</DialogDescription>
          </DialogHeader>
          {!detail ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-6">
              <Loader2 className="size-4 animate-spin" />加载中…
            </div>
          ) : (
            <div className="space-y-4">
              <section className="space-y-2">
                <p className="text-xs uppercase text-muted-foreground">基本资料</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div><Label className="text-xs">用户 ID</Label><div className="font-mono text-xs mt-1 break-all">{detail.userId}</div></div>
                  <div><Label className="text-xs">昵称</Label><div className="mt-1">{detail.nickname || "-"}</div></div>
                  <div><Label className="text-xs">账号</Label><div className="mt-1">{detail.username || "-"}</div></div>
                  <div><Label className="text-xs">邮箱</Label><div className="mt-1">{detail.email || "-"}</div></div>
                  <div><Label className="text-xs">注册来源</Label><div className="mt-1">{detail.registerSource || "-"}</div></div>
                  <div><Label className="text-xs">状态</Label><div className="mt-1">{detail.status === "active" ? "启用" : detail.status === "banned" ? "停用" : detail.status}</div></div>
                  <div><Label className="text-xs">注册时间</Label><div className="mt-1">{formatTime(detail.createdAt)}</div></div>
                  <div><Label className="text-xs">最近登录</Label><div className="mt-1">{formatTime(detail.lastLoginAt)}</div></div>
                </div>
              </section>
              <Separator />
              <section className="space-y-2">
                <p className="text-xs uppercase text-muted-foreground">已认证身份（{detail.identities.length}）</p>
                {detail.identities.length === 0 ? (
                  <p className="text-sm text-muted-foreground">尚未绑定任何外部身份。</p>
                ) : (
                  <div className="rounded-md border overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>签发方</TableHead>
                          <TableHead>认证来源</TableHead>
                          <TableHead>首次认证</TableHead>
                          <TableHead>最近认证</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.identities.map(identity => (
                          <TableRow key={identity.id}>
                            <TableCell className="font-mono text-xs">{identity.issuer}</TableCell>
                            <TableCell className="font-mono text-xs">{identity.connectionId}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{formatTime(identity.verifiedAt)}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{formatTime(identity.lastAuthenticatedAt)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </section>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDetailOpen(false); setDetail(null); }}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
