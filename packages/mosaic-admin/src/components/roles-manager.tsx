"use client";
import { Checkbox } from "@/components/ui/checkbox";
import { useInterfaceText } from "@/components/providers";
import { useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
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
  const text = useInterfaceText();
  const router = useRouter();
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const [removing, setRemoving] = useState<RoleRow | null>(null);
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
      if (!createForm.name.trim()) throw new Error(text("admin.ui.rolenameisrequired"));
      await request("/api/roles", { method: "POST", body: JSON.stringify(createForm) }, "create");
      setCreateOpen(false); setCreateForm({ name: "", remark: "" });
      setNotice(text("admin.ui.rolecreated"));
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotcreate")); }
    finally { setPending(null); }
  }

  async function updateRole() {
    if (!editing) return;
    setPending(String(editing.id)); setError("");
    try {
      await request(`/api/roles/${editing.id}`, { method: "PUT", body: JSON.stringify(editForm) }, "update");
      setEditing(null); setNotice(text("admin.ui.saved")); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotsave")); }
    finally { setPending(null); }
  }

  async function removeRole(row: RoleRow) {
    setPending(row.id + ":delete"); setError("");
    try {
      await request(`/api/roles/${row.id}`, { method: "DELETE" }, "delete");
      setRemoving(null); setNotice(text("admin.ui.roledeleted")); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotdelete")); }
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
      if (!catalogRes.ok) throw new Error(catalogPayload.message || catalogPayload.error || text("admin.ui.couldnotloadthepermissioncatalog"));
      if (!permsRes.ok) throw new Error(permsPayload.message || permsPayload.error || text("admin.ui.couldnotloadassignedpermissions"));
      setCatalog(Array.isArray(catalogPayload) ? catalogPayload : []);
      setSelectedPerms(new Set(Array.isArray(permsPayload) ? permsPayload : []));
    } catch (error) {
      setError(error instanceof Error ? error.message : text("admin.ui.couldnotload"));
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
      setPermEditing(null); setNotice(text("admin.ui.permissionssaved")); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotsave")); }
    finally { setPending(null); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-lg">{text("admin.ui.roles")}</CardTitle>
          {canWrite && (
            <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />{text("admin.ui.newrole")}</Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && query({ page: "1" })}
                placeholder={text("admin.ui.searchrolenames")}
                className="h-9 pl-9"
              />
            </div>
            <Button variant="outline" className="gap-1.5" onClick={() => query({ page: "1" })}>
              <RefreshCcw className="size-4" />{text("admin.ui.search")}</Button>
          </div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}

          <div className="rounded-md border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{text("admin.ui.name")}</TableHead>
                  <TableHead>{text("admin.ui.note")}</TableHead>
                  <TableHead className="text-right">{text("admin.ui.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {empty ? (
                  <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">{text("admin.ui.nomatchingrecords")}</TableCell></TableRow>
                ) : items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell className="max-w-96 truncate text-muted-foreground">{row.remark || "-"}</TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        {canPermWrite && (
                          <Button variant="ghost" size="sm" onClick={() => openPerms(row)} disabled={pending !== null} title={text("admin.ui.permissions")}>
                            <ShieldCheck className="size-4" />
                          </Button>
                        )}
                        {canWrite && (
                          <Button variant="ghost" size="sm" aria-label={text("admin.ui.edit2", { value: row.name })} onClick={() => openEdit(row)} disabled={pending !== null}>
                            <Pencil className="size-4" />
                          </Button>
                        )}
                        {canWrite && (
                          <Button variant="ghost" size="sm" onClick={event => { deleteTrigger.current = event.currentTarget; setRemoving(row); }} disabled={pending !== null} title={text("admin.ui.delete3")}>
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
            <span>{text("admin.pagination.records", { count: initial.total })}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={initial.page <= 1} onClick={() => query({ page: String(initial.page - 1) })}>{text("admin.ui.previous")}</Button>
              <Button variant="outline" size="sm" disabled={initial.page >= initial.totalPages} onClick={() => query({ page: String(initial.page + 1) })}>{text("admin.ui.next")}</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{text("admin.ui.newrole")}</DialogTitle>
            <DialogDescription>{text("admin.ui.aftercreationusepermissionstograntaccess")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2"><Label htmlFor="roles-manager-createForm-name">{text("admin.ui.name")}</Label><Input id="roles-manager-createForm-name" placeholder={text("admin.ui.namerequired")} value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} minLength={2} maxLength={20} /></div>
            <div className="space-y-2"><Label htmlFor="roles-manager-createForm-remark">{text("admin.ui.note")}</Label><Input id="roles-manager-createForm-remark" placeholder={text("admin.ui.note")} value={createForm.remark} onChange={(e) => setCreateForm({ ...createForm, remark: e.target.value })} maxLength={100} /></div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>{text("admin.ui.cancel")}</Button>
            <Button onClick={createRole} disabled={pending === "create"}>
              {pending === "create" && <Loader2 className="size-4 animate-spin" />}
              {text("admin.ui.create")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
          <DialogHeader><DialogTitle>{text("admin.dialog.role", { value: editing?.name })}</DialogTitle><DialogDescription>{text("admin.roles.editdescription")}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2"><Label htmlFor="roles-manager-editForm-name">{text("admin.ui.name")}</Label><Input id="roles-manager-editForm-name" placeholder={text("admin.ui.name")} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} minLength={2} maxLength={20} /></div>
            <div className="space-y-2"><Label htmlFor="roles-manager-editForm-remark">{text("admin.ui.note")}</Label><Input id="roles-manager-editForm-remark" placeholder={text("admin.ui.note")} value={editForm.remark} onChange={(e) => setEditForm({ ...editForm, remark: e.target.value })} maxLength={100} /></div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{text("admin.ui.cancel")}</Button>
            <Button onClick={updateRole} disabled={pending === String(editing?.id)}>
              {pending === String(editing?.id) && <Loader2 className="size-4 animate-spin" />}
              {text("admin.ui.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!permEditing} onOpenChange={(open) => !open && setPermEditing(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{text("admin.dialog.permissions", { value: permEditing?.name })}</DialogTitle>
            <DialogDescription>{text("admin.ui.permissionsaregroupedbyresourcesavingreplaces")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {catalog.length === 0 ? (
              <p className="text-sm text-muted-foreground">{text("admin.ui.nopermissionsareavailabletoassign")}</p>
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
                      {allOn ? text("admin.ui.clearall") : text("admin.ui.selectall")}
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {entry.actions.map(action => {
                      const code = `${entry.resource}:${action}`;
                      return (
                        <label key={code} className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={selectedPerms.has(code)}
                            onCheckedChange={checked => togglePerm(code)}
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
            <Button variant="outline" onClick={() => setPermEditing(null)}>{text("admin.ui.cancel")}</Button>
            <Button onClick={savePerms} disabled={pending !== null}>
              {pending === "perms:" + permEditing?.id && <Loader2 className="size-4 animate-spin" />}
              {text("admin.ui.savepermissions")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!removing} onOpenChange={open => !open && !pending && setRemoving(null)}>
        <AlertDialogContent onCloseAutoFocus={event => { event.preventDefault(); deleteTrigger.current?.focus(); }}><AlertDialogHeader><AlertDialogTitle>{text("admin.ui.delete3")}</AlertDialogTitle><AlertDialogDescription>{text("admin.ui.deleterolerolesassignedtouserscannot", { value: removing?.name })}</AlertDialogDescription></AlertDialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={!!pending}>{text("admin.ui.cancel")}</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={!!pending} onClick={event => { event.preventDefault(); if (removing) void removeRole(removing); }}>{text("admin.ui.delete3")}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
