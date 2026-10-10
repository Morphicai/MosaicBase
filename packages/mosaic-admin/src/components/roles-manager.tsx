"use client";
import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Pencil, Plus, RefreshCcw, Search, ShieldCheck, Trash2 } from "lucide-react";
import type { RolePage, RoleRow, PermCatalogEntry } from "@/lib/contracts";

type Props = {
  initial: RolePage;
  canWrite: boolean;
  canPermWrite: boolean;
};

export function RolesManager({ initial, canWrite, canPermWrite }: Props) {
  const router = useRouter();
  const [form, setForm] = useState({ name: "" });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<RoleRow | null>(null);
  const [permEditing, setPermEditing] = useState<RoleRow | null>(null);
  const [createForm, setCreateForm] = useState({ name: "", remark: "" });
  const [editForm, setEditForm] = useState({ name: "", remark: "" });
  const [catalog, setCatalog] = useState<PermCatalogEntry[]>([]);
  const [selectedPerms, setSelectedPerms] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const items = initial.items;
  const empty = useMemo(() => items.length === 0, [items]);

  async function request(url: string, options: RequestInit = {}, kind: "create" | "update" | "perms" | "delete" = "update") {
    setError(""); setNotice("");
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `${kind} failed`);
    return payload;
  }

  function query(params: Record<string, string>) {
    const q = new URLSearchParams();
    if (form.name.trim()) q.set("name", form.name.trim());
    for (const [k, v] of Object.entries(params)) q.set(k, v);
    router.push(`/roles?${q.toString()}`);
  }

  async function createRole() {
    setPending("create"); setError("");
    try {
      if (!createForm.name.trim()) throw new Error("角色名称必填");
      await request("/api/roles", { method: "POST", body: JSON.stringify(createForm) }, "create");
      setCreateOpen(false); setCreateForm({ name: "", remark: "" });
      setNotice("角色已创建");
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "创建失败"); }
    finally { setPending(null); }
  }

  async function updateRole() {
    if (!editing) return;
    setPending(String(editing.id)); setError("");
    try {
      await request(`/api/roles/${editing.id}`, { method: "PUT", body: JSON.stringify(editForm) }, "update");
      setEditing(null); setNotice("已保存"); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败"); }
    finally { setPending(null); }
  }

  async function removeRole(row: RoleRow) {
    if (!confirm(`确定删除角色「${row.name}」吗？已绑定用户的角色会被后端拒绝。`)) return;
    setPending(row.id + ":delete"); setError("");
    try {
      await request(`/api/roles/${row.id}`, { method: "DELETE" }, "delete");
      setNotice("角色已删除"); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "删除失败"); }
    finally { setPending(null); }
  }

  function openEdit(row: RoleRow) {
    setEditing(row);
    setEditForm({ name: row.name, remark: row.remark || "" });
    setError(""); setNotice("");
  }

  async function openPerms(row: RoleRow) {
    setPermEditing(row);
    setPending("perms:" + row.id); setError(""); setNotice("");
    try {
      const [catalogRes, permsRes] = await Promise.all([
        fetch("/api/roles/grantable-catalog"),
        fetch(`/api/roles/${row.id}/perms`),
      ]);
      const catalogPayload = await catalogRes.json().catch(() => []);
      const permsPayload = await permsRes.json().catch(() => []);
      if (!catalogRes.ok) throw new Error(catalogPayload.message || catalogPayload.error || "加载权限目录失败");
      if (!permsRes.ok) throw new Error(permsPayload.message || permsPayload.error || "加载现有权限失败");
      setCatalog(Array.isArray(catalogPayload) ? catalogPayload : []);
      setSelectedPerms(new Set(Array.isArray(permsPayload) ? permsPayload : []));
    } catch (error) {
      setError(error instanceof Error ? error.message : "加载失败");
      setPermEditing(null);
    }
    finally { setPending(null); }
  }

  function togglePerm(code: string) {
    const next = new Set(selectedPerms);
    if (next.has(code)) next.delete(code); else next.add(code);
    setSelectedPerms(next);
  }

  function toggleGroup(entry: PermCatalogEntry) {
    const codes = entry.actions.map(action => `${entry.resource}:${action}`);
    const allOn = codes.every(c => selectedPerms.has(c));
    const next = new Set(selectedPerms);
    for (const c of codes) { if (allOn) next.delete(c); else next.add(c); }
    setSelectedPerms(next);
  }

  async function savePerms() {
    if (!permEditing) return;
    setPending("perms:" + permEditing.id); setError("");
    try {
      await request(`/api/roles/${permEditing.id}/perms`, { method: "PUT", body: JSON.stringify({ menuCodes: Array.from(selectedPerms) }) }, "perms");
      setPermEditing(null); setNotice("权限已保存"); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败"); }
    finally { setPending(null); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-lg">角色</CardTitle>
          {canWrite && (
            <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />新建角色
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-1 min-w-48 items-center gap-2 border rounded-md px-3 py-1.5 bg-background">
              <Search className="size-4 text-muted-foreground" />
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && query({ page: "1" })}
                placeholder="按名称搜索"
                className="flex-1 bg-transparent text-sm outline-none"
              />
            </div>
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
                  <TableHead>名称</TableHead>
                  <TableHead>备注</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {empty ? (
                  <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">没有匹配数据</TableCell></TableRow>
                ) : items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell className="max-w-96 truncate text-muted-foreground">{row.remark || "-"}</TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        {canPermWrite && (
                          <Button variant="ghost" size="sm" onClick={() => openPerms(row)} disabled={pending !== null} title="权限">
                            <ShieldCheck className="size-4" />
                          </Button>
                        )}
                        {canWrite && (
                          <Button variant="ghost" size="sm" onClick={() => openEdit(row)} disabled={pending !== null}>
                            <Pencil className="size-4" />
                          </Button>
                        )}
                        {canWrite && (
                          <Button variant="ghost" size="sm" onClick={() => removeRole(row)} disabled={pending !== null} title="删除">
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
            <DialogTitle>新建角色</DialogTitle>
            <DialogDescription>创建后可在「权限」中为其分配菜单与接口权限。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input placeholder="名称（必填）" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} maxLength={60} />
            <Input placeholder="备注" value={createForm.remark} onChange={(e) => setCreateForm({ ...createForm, remark: e.target.value })} maxLength={200} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button onClick={createRole} disabled={pending === "create"}>
              {pending === "create" && <Loader2 className="size-4 animate-spin" />}
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>编辑角色「{editing?.name}」</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input placeholder="名称" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} maxLength={60} />
            <Input placeholder="备注" value={editForm.remark} onChange={(e) => setEditForm({ ...editForm, remark: e.target.value })} maxLength={200} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>取消</Button>
            <Button onClick={updateRole} disabled={pending === String(editing?.id)}>
              {pending === String(editing?.id) && <Loader2 className="size-4 animate-spin" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!permEditing} onOpenChange={(open) => !open && setPermEditing(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>「{permEditing?.name}」的权限</DialogTitle>
            <DialogDescription>按资源分组，勾选一个具体的「资源:动作」码，PUT 后整组替换。</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {catalog.length === 0 ? (
              <p className="text-sm text-muted-foreground">可分配权限目录为空。</p>
            ) : catalog.map(entry => {
              const codes = entry.actions.map(action => `${entry.resource}:${action}`);
              const allOn = codes.length > 0 && codes.every(c => selectedPerms.has(c));
              return (
                <div key={entry.resource} className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium">{entry.resource}</div>
                      <div className="text-xs text-muted-foreground">{entry.purpose}</div>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => toggleGroup(entry)} disabled={pending !== null}>
                      {allOn ? "全不选" : "全选"}
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {entry.actions.map(action => {
                      const code = `${entry.resource}:${action}`;
                      return (
                        <label key={code} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={selectedPerms.has(code)}
                            onChange={() => togglePerm(code)}
                            disabled={pending !== null}
                          />
                          <code className="text-xs">{code}</code>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPermEditing(null)}>取消</Button>
            <Button onClick={savePerms} disabled={pending !== null}>
              {pending === "perms:" + permEditing?.id && <Loader2 className="size-4 animate-spin" />}
              保存权限
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
