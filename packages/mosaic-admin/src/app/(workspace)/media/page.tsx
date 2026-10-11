import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { matches } from "@optimus/permission";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable } from "@/components/demo-core";
import { MediaGrid, MediaUpload } from "@/components/media-picker";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { mediaList, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import type { MediaPage } from "@/lib/contracts";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.medialibrary") }; }

export default async function MediaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry, input] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  const text = interfaceText(t);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:file:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const q = new URLSearchParams(Object.entries(input).flatMap(([k, v]) => typeof v === "string" ? [[k, v]] : []));
  let page: MediaPage;
  try { page = await mediaList((await sessionToken())!, q); }
  catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={"/media?" + q} />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:file:write"));
  const keyword = q.get("keyword") || "";
  const accessType = q.get("accessType") || "";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">{text("admin.ui.medialibrary")}</h2>
          <p className="text-sm text-muted-foreground">{text("admin.media.description", { count: page.total })}</p>
        </div>
        <MediaUpload canWrite={canWrite} />
      </div>

      <form action="/media" method="get" className="flex flex-wrap items-center gap-2">
        <Input name="keyword" placeholder={text("admin.ui.searchfilenames")} defaultValue={keyword} className="h-9 w-full max-w-xs" aria-label={text("admin.ui.searchmedia")} />
        <Select name="accessType" defaultValue={accessType || "all"}>
          <SelectTrigger className="h-9 w-32" aria-label={text("admin.ui.visibility2")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{text("admin.ui.all")}</SelectItem>
            <SelectItem value="public">{text("admin.ui.public2")}</SelectItem>
            <SelectItem value="private">{text("admin.ui.private")}</SelectItem>
          </SelectContent>
        </Select>
        <Button type="submit" size="sm">{text("admin.ui.filter")}</Button>
        {(keyword || accessType) && <a href="/media" className="text-sm text-muted-foreground hover:underline">{text("admin.ui.clear")}</a>}
      </form>

      <MediaGrid page={page} canWrite={canWrite} />

      {page.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{text("admin.ui.total")}{page.total} {text("admin.ui.filespage")}{page.page} / {page.totalPages} {text("admin.ui.page")}</span>
          <div className="flex items-center gap-2">
            {page.page > 1 && <Button size="sm" variant="outline" asChild><a href={"/media?" + new URLSearchParams({ ...Object.fromEntries(q.entries()), page: String(page.page - 1) })}>{text("admin.ui.previous")}</a></Button>}
            {page.page < page.totalPages && <Button size="sm" variant="outline" asChild><a href={"/media?" + new URLSearchParams({ ...Object.fromEntries(q.entries()), page: String(page.page + 1) })}>{text("admin.ui.next")}</a></Button>}
          </div>
        </div>
      )}
    </div>
  );
}
