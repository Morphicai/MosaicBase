import Link from "next/link";
import { ArrowUpRight, Plus, Variable } from "lucide-react";
import { matches } from "@mosaic-base/permission";
import { notFound } from "next/navigation";
import type { MetadataSummary } from "@/components/metadata-workspace";
import { StatusPanel } from "@/components/status-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { core } from "@/lib/core";
import { contentModelsEnabled } from "@/lib/content-models";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";

const root = "/content-models/metadata";

export default async function MetadataPage() {
  if (!contentModelsEnabled()) notFound();
  const [{ t, locale }, { user }, token] = await Promise.all([dictionary(), requireAdmin(), sessionToken()]);
  if (!user || !token) return <StatusPanel t={t} />;
  const has = (permission: string) => user.type === 0 || user.perms.some(held => matches(held, permission));
  if (!has("platform:content:read")) return <StatusPanel t={t} kind="forbidden" />;
  const zh = locale === "zh-CN";
  const message = (cn: string, en: string) => zh ? cn : en;
  let rows: MetadataSummary[];
  try { rows = await core<MetadataSummary[]>("manage/content/metadata/groups", token); }
  catch { return <StatusPanel t={t} retry={root} />; }
  const create = has("platform:content-model:define") &&
    <Button asChild><Link href={root + "/new"}><Plus />{message("新建元数据", "New metadata")}</Link></Button>;
  return <div className="space-y-6">
    <WorkspacePageHeading title={t.workspaceNav.items.metadata}
      description={message("管理可供多个页面和应用读取的数据。", "Manage data shared by pages and applications.")} actions={rows.length ? create : undefined} />
    {rows.length === 0 ? <EmptyState icon={<Variable />} title={message("暂无元数据", "No metadata yet")} action={create} /> :
      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow>
            <TableHead>{message("名称", "Name")}</TableHead>
            <TableHead>{message("作用域", "Scope")}</TableHead>
            <TableHead>{message("状态", "Status")}</TableHead>
            <TableHead><span className="sr-only">{message("查看详情", "View details")}</span></TableHead>
          </TableRow></TableHeader>
          <TableBody>{rows.map(row => {
            const href = root + "/" + encodeURIComponent(row.scope) + "/" + encodeURIComponent(row.key);
            return <TableRow key={row.scope + "/" + row.key}>
              <TableCell><Link href={href} className="block font-medium hover:underline">{row.title}<span className="block text-xs font-normal text-muted-foreground">{row.key}</span></Link></TableCell>
              <TableCell>{row.scope === "shared" ? message("共享", "Shared") : row.scope}</TableCell>
              <TableCell><Badge variant={row.publishedVersion ? "secondary" : "outline"}>
                {!row.publishedVersion ? message("草稿", "Draft") : row.draftVersion === row.publishedVersion ? message("已发布", "Published")
                  : message("已发布 · 有新草稿", "Published · draft pending")}
              </Badge></TableCell>
              <TableCell className="text-right"><Button asChild variant="ghost" size="icon-sm">
                <Link href={href} aria-label={message("查看详情", "View details") + " " + row.title}><ArrowUpRight /></Link>
              </Button></TableCell>
            </TableRow>;
          })}</TableBody>
        </Table>
      </div>}
  </div>;
}
