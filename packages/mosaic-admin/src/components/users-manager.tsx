"use client";
import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Pencil, Plus, RefreshCcw, Search, KeyRound, Ban, UserCheck, Trash2 } from "lucide-react";
import type { AdminUserPage, AdminUserRow, AdminUserUpdateInput, RoleRow } from "@/lib/contracts";

type Props = {
  initial: AdminUserPage;
  roles: RoleRow[];
  currentUserId: string;
  canWrite: boolean;
};

export function UsersManager({ initial, roles, currentUserId, canWrite }: Props) {
  const router = useRouter();
  const [form, setForm] = useState({ account: "", status: "" });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [createForm, setCreateForm] = useState({ account: "", fullName: "", password: "", email: "", phoneNum: "" });
  const [editForm, setEditForm] = useState({ fullName: "", email: "", phoneNum: "", roleIds: [] as string[] });
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const items = initial.items;
  const empty = useMemo(() => items.length === 0, [items]);

  async function request(url: string, options: RequestInit = {}, kind: "create" | "update" | "status" | "reset" | "delete" = "update") {
    setError(""); setNotice("");
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `${kind} failed`);
    return payload;
  }

  function query(params: Record<string, string>) {
    const q = new URLSearchParams();
    if (form.account.trim()) q.set("account", form.account.trim());
    if (form.status) q.set("status", form.status);
    for (const [k, v] of Object.entries(params)) q.set(k, v);
    router.push(`/users?${q.toString()}`);
  }

  async function createAccount() {
    setPending("create"); setError("");
    try {
      if (!createForm.account.trim() || !createForm.password || createForm.password.length < 8) throw new Error("账号与密码（至少 8 位）必填");
      await request("/api/users", { method: "POST", body: JSON.stringify(createForm) }, "create");
      setCreateOpen(false); setCreateForm({ account: "", fullName: "", password: "", email: "", phoneNum: "" });
      setNotice("账号已创建");
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "创建失败"); }
    finally { setPending(null); }
  }

  async function updateAccount() {
    if (!editing) return;
    setPending(editing.id); setError("");
    try {
      await request(`/api/users/${editing.id}`, { method: "PUT", body: JSON.stringify(editForm) }, "update");
      setEditing(null); setNotice("已保存"); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败"); }
    finally { setPending(null); }
  }

  async function setStatus(row: AdminUserRow, next: 0 | 1) {
    if (row.id === currentUserId) { setError("不能停用自己"); return; }
    setPending(row.id + ":status"); setError("");
    try {
      await request(`/api/users/${row.id}/status`, { method: "PUT", body: JSON.stringify({ status: next }) }, "status");
      setNotice(next === 1 ? "已启用" : "已停用"); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "操作失败"); }
    finally { setPending(null); }
  }

  async function resetPassword(row: AdminUserRow) {
    setPending(row.id + ":reset"); setError("");
    try {
      await request(`/api/users/${row.id}/reset-password`, { method: "POST" }, "reset");
      setNotice(`已重置「${row.account}」的密码为默认密码（请使用部署文档所述的受控恢复流程获知）`);
    } catch (error) { setError(error instanceof Error ? error.message : "重置失败"); }
    finally { setPending(null); }
  }

  async function removeAccount(row: AdminUserRow) {
    if (row.id === currentUserId) { setError("不能删除自己"); return; }
    if (!confirm(`确定删除「${row.account}」吗？仅虚拟删除，可联系管理员恢复。`)) return;
    setPending(row.id + ":delete"); setError("");
    try {
      await request(`/api/users/${row.id}`, { method: "DELETE" }, "delete");
      setNotice("账号已删除"); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "删除失败"); }
    finally { setPending(null); }
  }

  function openEdit(row: AdminUserRow) {
    setEditing(row);
    setEditForm({ fullName: row.fullName || "", email: row.email || "", phoneNum: row.phoneNum || "", roleIds: [] });
    setError(""); setNotice("");
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-lg">运营账号</CardTitle>
          {canWrite && (
            <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />新建账号
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-1 min-w-48 items-center gap-2 border rounded-md px-3 py-1.5 bg-background">
              <Search className="size-4 text-muted-foreground" />
              <input
                value={form.account}
                onChange={(e) => setForm({ ...form, account: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && query({ page: "1" })}
                placeholder="按账号搜索"
                className="flex-1 bg-transparent text-sm outline-none"
              />
            </div>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}
              className="h-9 rounded-md border bg-background px-3 text-sm">
              <option value="">全部状态</option>
              <option value="1">启用</option>
              <option value="0">停用</option>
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
                  <TableHead>账号</TableHead>
                  <TableHead>姓名</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>角色</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {empty ? (
                  <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">没有匹配数据</TableCell></TableRow>
                ) : items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">
                      {row.account}
                      {row.type === 0 && <Badge variant="secondary" className="ml-2">超管</Badge>}
                      {row.id === currentUserId && <Badge variant="outline" className="ml-2">当前</Badge>}
                    </TableCell>
                    <TableCell>{row.fullName || "-"}</TableCell>
                    <TableCell>
                      {row.status === 1
                        ? <Badge variant="default" className="bg-emerald-500/20 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">启用</Badge>
                        : <Badge variant="secondary" className="text-destructive">停用</Badge>}
                    </TableCell>
                    <TableCell className="max-w-56 truncate text-muted-foreground">{"-"}</TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        {canWrite && row.id !== currentUserId && (
                          row.status === 1 ? (
                            <Button variant="ghost" size="sm" onClick={() => setStatus(row, 0)} disabled={pending !== null} title="停用">
                              <Ban className="size-4" />
                            </Button>
                          ) : (
                            <Button variant="ghost" size="sm" onClick={() => setStatus(row, 1)} disabled={pending !== null} title="启用">
                              <UserCheck className="size-4" />
                            </Button>
                          )
                        )}
                        {canWrite && (
                          <Button variant="ghost" size="sm" onClick={() => openEdit(row)} disabled={pending !== null}>
                            <Pencil className="size-4" />
                          </Button>
                        )}
                        {canWrite && (
                          <Button variant="ghost" size="sm" onClick={() => resetPassword(row)} disabled={pending !== null} title="重置密码">
                            <KeyRound className="size-4" />
                          </Button>
                        )}
                        {canWrite && row.id !== currentUserId && (
                          <Button variant="ghost" size="sm" onClick={() => removeAccount(row)} disabled={pending !== null} title="删除">
                            <Trash2 className="size-4 text-destructive" />
                          </Button>
                        )}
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
              <Button variant="outline" size="sm" disabled={initial.page >= initial.totalPages} onClick={() => query({ page: String(initial.page + 1) })}>下一页</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建账号</DialogTitle>
            <DialogDescription>凭一次性密码登录后，请到个人中心修改密码。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input placeholder="账号（必填，32 字符内）" value={createForm.account} onChange={(e) => setCreateForm({ ...createForm, account: e.target.value })} maxLength={32} />
            <Input placeholder="姓名" value={createForm.fullName} onChange={(e) => setCreateForm({ ...createForm, fullName: e.target.value })} maxLength={30} />
            <Input placeholder="密码（必填，至少 8 位）" type="password" value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} maxLength={72} />
            <Input placeholder="邮箱" type="email" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} />
            <Input placeholder="手机号" value={createForm.phoneNum} onChange={(e) => setCreateForm({ ...createForm, phoneNum: e.target.value })} maxLength={20} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button onClick={createAccount} disabled={pending === "create"}>
              {pending === "create" && <Loader2 className="size-4 animate-spin" />}
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>编辑账号「{editing?.account}」</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input placeholder="姓名" value={editForm.fullName} onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} maxLength={30} />
            <Input placeholder="邮箱" type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
            <Input placeholder="手机号" value={editForm.phoneNum} onChange={(e) => setEditForm({ ...editForm, phoneNum: e.target.value })} maxLength={20} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>取消</Button>
            <Button onClick={updateAccount} disabled={pending === editing?.id}>
              {pending === editing?.id && <Loader2 className="size-4 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
