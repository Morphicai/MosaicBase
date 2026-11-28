"use client";
import { useInterfaceText, useInterfaceLocale } from "@/components/providers";
import { useState, useTransition } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";
import { useRouter } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Ban, Eye, RefreshCcw, Search, UserCheck } from "lucide-react";
import type { ClientUserPage, ClientUserRow, ClientUserDetail } from "@/lib/contracts";

type Props = {
  initial: ClientUserPage;
  canWrite: boolean;
};

function formatTime(value: string | undefined, locale: string) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(locale, { hour12: false });
}

export function ClientUsersManager({ initial, canWrite }: Props) {
  const text = useInterfaceText();
  const locale = useInterfaceLocale();
  const router = useRouter();
  const [browsing, startBrowse] = useTransition();
  const [form, setForm] = useState({ keyword: "", status: "" });
  const [detail, setDetail] = useState<ClientUserDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const items = initial.items;
  const empty = items.length === 0;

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
    startBrowse(() => router.push(`/client-users?${q.toString()}`));
  }

  async function setStatus(row: ClientUserRow, next: "active" | "banned") {
    setPending(row.userId + ":status"); setError("");
    try {
      await request(`/api/client-users/${row.userId}`, { method: "PUT", body: JSON.stringify({ status: next }) }, "status");
      setNotice(next === "active" ? text("admin.ui.enabled") : text("admin.ui.disabled"));
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : text("admin.ui.operationfailed")); }
    finally { setPending(null); }
  }

  async function openDetail(row: ClientUserRow) {
    setDetailOpen(true); setDetail(null);
    setPending(row.userId + ":detail"); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/client-users/${row.userId}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || payload.error || text("admin.ui.couldnotloaddetails"));
      setDetail(payload as ClientUserDetail);
    } catch (error) {
      setError(error instanceof Error ? error.message : text("admin.ui.couldnotloaddetails"));
      setDetailOpen(false);
    }
    finally { setPending(null); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-lg">{text("admin.ui.clientusers")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={form.keyword}
                onChange={(e) => setForm({ ...form, keyword: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && query({ page: "1" })}
                placeholder={text("admin.ui.searchnicknameaccountoremail")}
                className="h-9 pl-9"
              />
            </div>
            <Select value={form.status || "all"} onValueChange={status => setForm({ ...form, status: status === "all" ? "" : status })}>
              <SelectTrigger aria-label={text("admin.ui.status")} className="w-auto min-w-36"><SelectValue /></SelectTrigger>
              <SelectContent position="popper"><SelectItem value="all">{text("admin.ui.allstatuses")}</SelectItem><SelectItem value="active">{text("admin.ui.enabled2")}</SelectItem><SelectItem value="banned">{text("admin.ui.disabled2")}</SelectItem></SelectContent>
            </Select>
            <Button variant="outline" className="gap-1.5" onClick={() => query({ page: "1" })}>
              <RefreshCcw className="size-4" />{text("admin.ui.search")}</Button>
          </div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}

          {browsing ? <SkeletonRegion label={text("admin.ui.loading")}><SkeletonRows /></SkeletonRegion>
            : empty ? <EmptyState icon={<Search />} title={text("admin.ui.nomatchingrecords")} /> : (
          <div className="rounded-md border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{text("admin.ui.user")}</TableHead>
                  <TableHead>{text("admin.ui.email")}</TableHead>
                  <TableHead>{text("admin.ui.registrationsource")}</TableHead>
                  <TableHead>{text("admin.ui.status")}</TableHead>
                  <TableHead>{text("admin.ui.lastsignin")}</TableHead>
                  <TableHead className="text-right">{text("admin.ui.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => (
                  <TableRow key={row.userId}>
                    <TableCell className="font-medium">
                      {row.nickname || row.username || row.userId}
                      {row.username && row.nickname && <span className="ml-1 text-xs text-muted-foreground">@{row.username}</span>}
                    </TableCell>
                    <TableCell className="max-w-56 truncate">{row.email || "-"}</TableCell>
                    <TableCell><Badge variant="outline">{row.registerSource || "-"}</Badge></TableCell>
                    <TableCell>
                      {row.status === "active"
                        ? <Badge variant="default" className="bg-emerald-500/20 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">{text("admin.ui.enabled2")}</Badge>
                        : row.status === "banned"
                          ? <Badge variant="secondary" className="text-destructive">{text("admin.ui.disabled2")}</Badge>
                          : <Badge variant="secondary">{row.status}</Badge>}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">{formatTime(row.lastLoginAt, locale)}</TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        <Button variant="ghost" size="sm" onClick={() => openDetail(row)} disabled={pending !== null} title={text("admin.ui.details")}>
                          <Eye className="size-4" />
                        </Button>
                        {canWrite && (row.status === "active" ? (
                          <Button variant="ghost" size="sm" onClick={() => setStatus(row, "banned")} disabled={pending !== null} title={text("admin.ui.disabled2")}>
                            <Ban className="size-4 text-destructive" />
                          </Button>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => setStatus(row, "active")} disabled={pending !== null} title={text("admin.ui.enabled2")}>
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
          )}

          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{text("admin.ui.total")}{initial.total} {text("admin.ui.records")}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={initial.page <= 1} onClick={() => query({ page: String(initial.page - 1) })}>{text("admin.ui.previous")}</Button>
              <Button variant="outline" size="sm" disabled={items.length < initial.pageSize} onClick={() => query({ page: String(initial.page + 1) })}>{text("admin.ui.next")}</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={detailOpen} onOpenChange={(open) => { setDetailOpen(open); if (!open) setDetail(null); }}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{text("admin.ui.userdetails")}</DialogTitle>
            <DialogDescription>{text("admin.ui.basicprofileandverifiedexternalidentities")}</DialogDescription>
          </DialogHeader>
          {!detail ? (
            <SkeletonRegion label={text("admin.ui.loading")}><SkeletonRows /></SkeletonRegion>
          ) : (
            <div className="space-y-4">
              <section className="space-y-2">
                <p className="text-xs uppercase text-muted-foreground">{text("admin.ui.profile")}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div><Label className="text-xs">{text("admin.ui.userid")}</Label><div className="font-mono text-xs mt-1 break-all">{detail.userId}</div></div>
                  <div><Label className="text-xs">{text("admin.ui.nickname")}</Label><div className="mt-1">{detail.nickname || "-"}</div></div>
                  <div><Label className="text-xs">{text("admin.ui.account")}</Label><div className="mt-1">{detail.username || "-"}</div></div>
                  <div><Label className="text-xs">{text("admin.ui.email")}</Label><div className="mt-1">{detail.email || "-"}</div></div>
                  <div><Label className="text-xs">{text("admin.ui.registrationsource")}</Label><div className="mt-1">{detail.registerSource || "-"}</div></div>
                  <div><Label className="text-xs">{text("admin.ui.status")}</Label><div className="mt-1">{detail.status === "active" ? text("admin.ui.enabled2") : detail.status === "banned" ? text("admin.ui.disabled2") : detail.status}</div></div>
                  <div><Label className="text-xs">{text("admin.ui.registered")}</Label><div className="mt-1">{formatTime(detail.createdAt, locale)}</div></div>
                  <div><Label className="text-xs">{text("admin.ui.lastsignin")}</Label><div className="mt-1">{formatTime(detail.lastLoginAt, locale)}</div></div>
                </div>
              </section>
              <Separator />
              <section className="space-y-2">
                <p className="text-xs uppercase text-muted-foreground">{text("admin.ui.verifiedidentities")}{detail.identities.length}）</p>
                {detail.identities.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{text("admin.ui.noexternalidentitiesarelinked")}</p>
                ) : (
                  <div className="rounded-md border overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{text("admin.ui.issuer")}</TableHead>
                          <TableHead>{text("admin.ui.authenticationsource")}</TableHead>
                          <TableHead>{text("admin.ui.firstverified")}</TableHead>
                          <TableHead>{text("admin.ui.lastverified")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.identities.map(identity => (
                          <TableRow key={identity.id}>
                            <TableCell className="font-mono text-xs">{identity.issuer}</TableCell>
                            <TableCell className="font-mono text-xs">{identity.connectionId}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{formatTime(identity.verifiedAt, locale)}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{formatTime(identity.lastAuthenticatedAt, locale)}</TableCell>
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
            <Button variant="outline" onClick={() => { setDetailOpen(false); setDetail(null); }}>{text("admin.ui.close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
