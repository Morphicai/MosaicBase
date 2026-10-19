"use client";
import { useInterfaceText, useInterfaceLocale } from "@/components/providers";
import { useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Pencil, Plus, RefreshCcw, Search, KeyRound, Ban, UserCheck, Trash2 } from "lucide-react";
import type { AdminUserPage, AdminUserRow, RoleRow } from "@/lib/contracts";

type Props = {
  initial: AdminUserPage;
  roles: RoleRow[] | null;
  isSuperAdmin: boolean;
  currentUserId: string;
  canWrite: boolean;
};

export function UsersManager({ initial, roles, currentUserId, isSuperAdmin, canWrite }: Props) {
  const text = useInterfaceText();
  const locale = useInterfaceLocale();
  const router = useRouter();
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const [resetting, setResetting] = useState<AdminUserRow | null>(null);
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [temporaryDeadline, setTemporaryDeadline] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<AdminUserRow | null>(null);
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
      if (!createForm.account.trim() || !createForm.password || createForm.password.length < 8) throw new Error(text("admin.ui.accountandpasswordarerequiredpasswordsmust"));
      await request("/api/users", { method: "POST", body: JSON.stringify(createForm) }, "create");
      setCreateOpen(false); setCreateForm({ account: "", fullName: "", password: "", email: "", phoneNum: "" });
      setNotice(text("admin.ui.accountcreated"));
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotcreate")); }
    finally { setPending(null); }
  }

  async function updateAccount() {
    if (!editing) return;
    setPending(editing.id); setError("");
    try {
      await request(`/api/users/${editing.id}`, { method: "PUT", body: JSON.stringify({ ...editForm, roleIds: roles ? editForm.roleIds : undefined }) }, "update");
      setEditing(null); setNotice(text("admin.ui.saved")); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotsave")); }
    finally { setPending(null); }
  }

  async function setStatus(row: AdminUserRow, next: 0 | 1) {
    if (String(row.id) === currentUserId) { setError(text("admin.ui.youcannotdisableyourownaccount")); return; }
    setPending(row.id + ":status"); setError("");
    try {
      await request(`/api/users/${row.id}/status`, { method: "PUT", body: JSON.stringify({ status: next }) }, "status");
      setNotice(next === 1 ? text("admin.ui.enabled") : text("admin.ui.disabled")); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.operationfailed")); }
    finally { setPending(null); }
  }

  async function resetPassword(row: AdminUserRow) {
    setPending(row.id + ":reset"); setError("");
    try {
      const result = await request(`/api/users/${row.id}/reset-password`, { method: "POST", body: JSON.stringify({}) }, "reset");
      setTemporaryPassword(result.temporaryPassword);
      setTemporaryDeadline(result.expiresAt);
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotresetpassword")); }
    finally { setPending(null); }
  }

  async function removeAccount(row: AdminUserRow) {
    if (String(row.id) === currentUserId) { setError(text("admin.ui.youcannotdeleteyourownaccount")); return; }
    setPending(row.id + ":delete"); setError("");
    try {
      await request(`/api/users/${row.id}`, { method: "DELETE" }, "delete");
      setRemoving(null); setNotice(text("admin.ui.accountdeleted")); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.couldnotdelete")); }
    finally { setPending(null); }
  }

  function openEdit(row: AdminUserRow) {
    setEditing(row);
    setEditForm({ fullName: row.fullName || "", email: row.email || "", phoneNum: row.phoneNum || "", roleIds: row.roles.map(role => String(role.id)) });
    setError(""); setNotice("");
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-lg">{text("admin.ui.operatoraccounts")}</CardTitle>
          {canWrite && (
            <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />{text("admin.ui.newaccount")}</Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={form.account}
                onChange={(e) => setForm({ ...form, account: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && query({ page: "1" })}
                placeholder={text("admin.ui.searchaccounts")}
                className="h-9 pl-9"
              />
            </div>
            <Select value={form.status || "all"} onValueChange={status => setForm({ ...form, status: status === "all" ? "" : status })}>
              <SelectTrigger aria-label={text("admin.ui.status")} className="w-auto min-w-36"><SelectValue /></SelectTrigger>
              <SelectContent position="popper"><SelectItem value="all">{text("admin.ui.allstatuses")}</SelectItem><SelectItem value="1">{text("admin.ui.enabled2")}</SelectItem><SelectItem value="0">{text("admin.ui.disabled2")}</SelectItem></SelectContent>
            </Select>
            <Button variant="outline" className="gap-1.5" onClick={() => query({ page: "1" })}>
              <RefreshCcw className="size-4" />{text("admin.ui.search")}</Button>
          </div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}

          <div className="rounded-md border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{text("admin.ui.account")}</TableHead>
                  <TableHead>{text("admin.ui.name2")}</TableHead>
                  <TableHead>{text("admin.ui.status")}</TableHead>
                  <TableHead>{text("admin.ui.roles")}</TableHead>
                  <TableHead className="text-right">{text("admin.ui.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {empty ? (
                  <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">{text("admin.ui.nomatchingrecords")}</TableCell></TableRow>
                ) : items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">
                      {row.account}
                      {row.type === 0 && <Badge variant="secondary" className="ml-2">{text("admin.ui.superadmin")}</Badge>}
                      {String(row.id) === currentUserId && <Badge variant="outline" className="ml-2">{text("admin.ui.you")}</Badge>}
                    </TableCell>
                    <TableCell>{row.fullName || "-"}</TableCell>
                    <TableCell>
                      {row.status === 1
                        ? <Badge variant="default" className="bg-emerald-500/20 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">{text("admin.ui.enabled2")}</Badge>
                        : <Badge variant="secondary" className="text-destructive">{text("admin.ui.disabled2")}</Badge>}
                    </TableCell>
                    <TableCell className="max-w-56 text-muted-foreground"><span className="block truncate" title={row.roles.map(role => role.name).join(", ")}>{row.roles.map(role => role.name).join(", ") || "-"}</span></TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        {canWrite && row.type !== 0 && String(row.id) !== currentUserId && (
                          row.status === 1 ? (
                            <Button variant="ghost" size="sm" onClick={() => setStatus(row, 0)} disabled={pending !== null} title={text("admin.ui.disabled2")}>
                              <Ban className="size-4" />
                            </Button>
                          ) : (
                            <Button variant="ghost" size="sm" onClick={() => setStatus(row, 1)} disabled={pending !== null} title={text("admin.ui.enabled2")}>
                              <UserCheck className="size-4" />
                            </Button>
                          )
                        )}
                        {canWrite && row.status === 1 && (row.type !== 0 || isSuperAdmin) && (
                          <Button variant="ghost" size="sm" aria-label={text("admin.ui.edit2", { value: row.account })} onClick={() => openEdit(row)} disabled={pending !== null}>
                            <Pencil className="size-4" />
                          </Button>
                        )}
                        {canWrite && row.status === 1 && String(row.id) !== currentUserId && (row.type !== 0 || isSuperAdmin) && (
                          <Button variant="ghost" size="sm" onClick={() => { setError(""); setTemporaryPassword(""); setCopied(false); setResetting(row); }} disabled={pending !== null} title={text("admin.ui.resetpassword")}>
                            <KeyRound className="size-4" />
                          </Button>
                        )}
                        {canWrite && row.type !== 0 && String(row.id) !== currentUserId && (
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
            <DialogTitle>{text("admin.ui.newaccount")}</DialogTitle>
            <DialogDescription>{text("admin.ui.setaninitialpasswordtheaccountowner")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2"><Label htmlFor="users-manager-createForm-account">{text("admin.ui.account")}</Label><Input id="users-manager-createForm-account" placeholder={text("admin.ui.accountrequireduptocharacters")} value={createForm.account} onChange={(e) => setCreateForm({ ...createForm, account: e.target.value })} minLength={5} maxLength={20} /></div>
            <div className="space-y-2"><Label htmlFor="users-manager-createForm-fullName">{text("admin.ui.name")}</Label><Input id="users-manager-createForm-fullName" placeholder={text("admin.ui.name2")} value={createForm.fullName} onChange={(e) => setCreateForm({ ...createForm, fullName: e.target.value })} maxLength={30} /></div>
            <div className="space-y-2"><Label htmlFor="users-manager-createForm-password">{text("admin.form.password")}</Label><Input id="users-manager-createForm-password" placeholder={text("admin.ui.passwordrequiredatleastcharacters")} type="password" value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} maxLength={72} /></div>
            <div className="space-y-2"><Label htmlFor="users-manager-createForm-email">{text("admin.ui.email")}</Label><Input id="users-manager-createForm-email" placeholder={text("admin.ui.email")} type="email" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor="users-manager-createForm-phoneNum">{text("admin.ui.phonenumber")}</Label><Input id="users-manager-createForm-phoneNum" placeholder={text("admin.ui.phonenumber")} value={createForm.phoneNum} onChange={(e) => setCreateForm({ ...createForm, phoneNum: e.target.value })} maxLength={20} /></div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>{text("admin.ui.cancel")}</Button>
            <Button onClick={createAccount} disabled={pending === "create"}>
              {pending === "create" && <Loader2 className="size-4 animate-spin" />}
              {text("admin.ui.create")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto">
          <DialogHeader><DialogTitle>{text("admin.dialog.account", { value: editing?.account })}</DialogTitle><DialogDescription>{text("admin.users.editdescription")}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2"><Label htmlFor="users-manager-editForm-fullName">{text("admin.ui.name")}</Label><Input id="users-manager-editForm-fullName" placeholder={text("admin.ui.name2")} value={editForm.fullName} onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} maxLength={30} /></div>
            <div className="space-y-2"><Label htmlFor="users-manager-editForm-email">{text("admin.ui.email")}</Label><Input id="users-manager-editForm-email" placeholder={text("admin.ui.email")} type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor="users-manager-editForm-phoneNum">{text("admin.ui.phonenumber")}</Label><Input id="users-manager-editForm-phoneNum" placeholder={text("admin.ui.phonenumber")} value={editForm.phoneNum} onChange={(e) => setEditForm({ ...editForm, phoneNum: e.target.value })} maxLength={20} /></div>
            {roles && <fieldset className="space-y-2 rounded-md border p-3"><legend className="px-1 text-sm font-medium">{text("admin.ui.roles")}</legend>
              {roles.map(role => <Label key={role.id} className="flex min-h-9 items-center gap-2"><Checkbox checked={editForm.roleIds.includes(String(role.id))} onCheckedChange={checked => setEditForm(previous => ({ ...previous, roleIds: checked ? [...previous.roleIds, String(role.id)] : previous.roleIds.filter(id => id !== String(role.id)) }))} />{role.name}</Label>)}
              {editForm.roleIds.filter(id => !roles.some(role => String(role.id) === id)).map(id => <Label key={id} className="flex min-h-9 items-center gap-2"><Checkbox checked onCheckedChange={() => setEditForm(previous => ({ ...previous, roleIds: previous.roleIds.filter(value => value !== id) }))} />{editing?.roles.find(role => String(role.id) === id)?.name ?? id}</Label>)}
            </fieldset>}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{text("admin.ui.cancel")}</Button>
            <Button onClick={updateAccount} disabled={pending === editing?.id}>
              {pending === editing?.id && <Loader2 className="size-4 animate-spin" />}
              {text("admin.ui.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!resetting} onOpenChange={open => { if (!open && !pending) { setResetting(null); setTemporaryPassword(""); setCopied(false); } }}>
        <DialogContent onInteractOutside={event => pending && event.preventDefault()} onEscapeKeyDown={event => pending && event.preventDefault()}>
          <DialogHeader><DialogTitle>{text("admin.ui.resetpassword")}</DialogTitle><DialogDescription>{text(temporaryPassword ? "admin.users.resetresult" : "admin.users.resetconfirm", { value: resetting?.account })}</DialogDescription></DialogHeader>
          {temporaryPassword && <div className="space-y-2"><Label htmlFor="temporary-password">{text("admin.users.temporarypassword")}</Label><Input id="temporary-password" readOnly value={temporaryPassword} autoComplete="off" className="font-mono" onFocus={event => event.target.select()} />{temporaryDeadline && <p className="text-sm text-muted-foreground">{text("admin.users.recoverydeadline", { time: new Date(temporaryDeadline).toLocaleString(locale) })}</p>}<Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(temporaryPassword); setCopied(true); } catch { setError(text("admin.users.copyfailed")); } }}>{text(copied ? "admin.users.copied" : "admin.users.copy")}</Button></div>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter><Button variant="outline" disabled={!!pending} onClick={() => { setResetting(null); setTemporaryPassword(""); }}>{text(temporaryPassword ? "admin.users.close" : "admin.ui.cancel")}</Button>{!temporaryPassword && <Button disabled={!!pending} onClick={() => resetting && resetPassword(resetting)}>{pending && <Loader2 className="size-4 animate-spin" />}{text("admin.users.confirmreset")}</Button>}</DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!removing} onOpenChange={open => !open && !pending && setRemoving(null)}>
        <AlertDialogContent onCloseAutoFocus={event => { event.preventDefault(); deleteTrigger.current?.focus(); }}><AlertDialogHeader><AlertDialogTitle>{text("admin.ui.delete3")}</AlertDialogTitle><AlertDialogDescription>{text("admin.ui.deletetheaccountwillbedeactivatedand", { value: removing?.account })}</AlertDialogDescription></AlertDialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={!!pending}>{text("admin.ui.cancel")}</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={!!pending} onClick={event => { event.preventDefault(); if (removing) void removeAccount(removing); }}>{text("admin.ui.delete3")}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
