import { interfaceText } from "@/lib/interface-text";
import Link from "next/link";
import { Tags } from "lucide-react";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { EntityIcon } from "@/components/ui/entity-icon";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { CategoryFormDialog, DeleteCategoryDialog } from "@/components/category-dialogs";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { categoryTree, CoreError, siteLanguages } from "@/lib/core";
import { systemContentFields } from "@/lib/content-models";
import { SYSTEM_CONTENT_MODELS } from "@/lib/content-models-contract";
import { StatusPanel } from "@/components/status-panel";
import type { CategoryRow } from "@/lib/contracts";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.categories") }; }

function flatten(items: CategoryRow[], depth = 0): (CategoryRow & { depth: number })[] {
  return items.flatMap(row => [{ ...row, depth }, ...flatten(row.children ?? [], depth + 1)]);
}

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry, input] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  const text = interfaceText(t);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:content:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const nameFilter = typeof input.name === "string" ? input.name : undefined;
  let page, extensionSchema, languages;
  try {
    const token = (await sessionToken())!;
    [page, extensionSchema, languages] = await Promise.all([categoryTree(token, nameFilter), systemContentFields(token, SYSTEM_CONTENT_MODELS.categories), siteLanguages()]);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/categories" />;
  }

  const rows = flatten(page.items);
  const canWrite = entry.user.perms.some(p => matches(p, "platform:content:write"));

  return (
    <div className="space-y-6">
      <WorkspacePageHeading title={t.categories || text("admin.ui.categories")}
        description={text("admin.category.description", { count: page.total })}
        actions={canWrite && <CategoryFormDialog mode="create" flat={rows} canWrite={canWrite} extensionSchema={extensionSchema} languages={languages} />} />

      <form action="/categories" method="get" className="flex items-center gap-2">
        <Input name="name" placeholder={text("admin.ui.searchnamesoridentifiers")} defaultValue={nameFilter || ""} className="h-9 w-full max-w-xs" aria-label={text("admin.ui.searchcategories")} />
        <Button type="submit" size="sm">{text("admin.ui.filter")}</Button>
        {nameFilter && <Link href="/categories" className="text-sm text-muted-foreground hover:underline">{text("admin.ui.clear")}</Link>}
      </form>

      {rows.length === 0 ? (
        <EmptyState icon={<Tags />} title={text(nameFilter ? "admin.ui.nomatchingrecords" : "admin.ui.nocategoriesyet")}
          description={text("admin.ui.adjustthesearchorchoosenewcategory")} />
      ) : (
        <Card><CardContent className="p-0"><Table scrollLabel={text("admin.ui.categories")}><TableHeader><TableRow>{[text("admin.ui.categories"), text("admin.ui.identifier2"), text("admin.ui.parent"), text("admin.ui.coverlimit"), text("admin.ui.versionlimit"), text("admin.ui.order")].map((title, index) => <TableHead key={title} className={index === 0 ? "pl-6" : "whitespace-nowrap"}>{title}</TableHead>)}{canWrite && <TableHead className="text-right">{text("admin.ui.actions")}</TableHead>}</TableRow></TableHeader><TableBody>
          {rows.map(c => (
            <TableRow key={c.id}>
              <TableCell className="py-3 pl-6">
                <div style={{ paddingInlineStart: c.depth * 18 }} className="flex items-center gap-2.5 font-medium">
                  <EntityIcon name={c.name} icon={c.icon} />
                  <span>{c.name}</span>
                </div>
              </TableCell>
              <TableCell className="text-xs text-muted-foreground">{c.code}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{c.parentId ? rows.find(r => r.id === c.parentId)?.name || "#" + c.parentId : text("admin.category.root")}</TableCell>
              <TableCell className="text-muted-foreground">{c.config?.maxCoverImages ?? "—"}</TableCell>
              <TableCell className="text-muted-foreground">{c.config?.maxVersions ?? "—"}</TableCell>
              <TableCell className="tabular-nums">{c.sortWeight ?? 0}</TableCell>
              {canWrite && <TableCell className="pr-6 text-right">
                <div className="flex items-center justify-end gap-0.5">
                  <CategoryFormDialog mode="edit" category={c} flat={rows} canWrite={canWrite} extensionSchema={extensionSchema} languages={languages} />
                  <DeleteCategoryDialog category={c} canWrite={canWrite} />
                </div>
              </TableCell>}
            </TableRow>
          ))}
        </TableBody></Table></CardContent></Card>
      )}
    </div>
  );
}
