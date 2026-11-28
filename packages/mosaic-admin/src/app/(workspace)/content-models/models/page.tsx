import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Database } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ContentModelCreate } from "@/components/content-model-create";
import { EmptyState } from "@/components/ui/empty-state";
import { EntityIcon } from "@/components/ui/entity-icon";
import { StatusPanel } from "@/components/status-panel";
import { contentFailurePanel } from "@/components/content-page-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import {
  CONTENT_MODEL_LIST_PATH, CONTENT_MODELS_PATH, CONTENT_MODELS_CORE_ROUTE, contentLabel, contentModelPath, contentScopeName, contentScopePath,
  type ContentModelView, type ContentScopeView,
} from "@/lib/content-models-contract";
import { contentModelsEnabled, contentScopes, systemContentModels, systemModelActions } from "@/lib/content-models";
import { core, siteLanguages } from "@/lib/core";
import { dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
import { requireAdmin, sessionToken } from "@/lib/session";

export async function generateMetadata() {
  const { t } = await dictionary();
  return { title: interfaceText(t)("admin.content.models.heading") };
}

type Row = { scope: ContentScopeView; models: ContentModelView[]; failed: boolean };

/**
 * 当前用户能管理的全部内容模型（站内与应用）。作用域清单来自 Core，
 * 每个作用域的模型单独取数：单个作用域读不到时在表里标出，不拖垮其它作用域。
 */
export default async function ContentModelListPage() {
  if (!contentModelsEnabled()) notFound();
  const [{ t, locale }, entry, token] = await Promise.all([dictionary(), requireAdmin(), sessionToken()]);
  if (!entry.user) return <StatusPanel t={t} retry={CONTENT_MODELS_PATH} />;
  const text = interfaceText(t);
  let scopes: ContentScopeView[];
  try {
    scopes = await contentScopes(token!);
  } catch (error) {
    return contentFailurePanel(t, error);
  }
  const siteLabel = text("admin.content.scope.site");
  const [lists, languages, system] = await Promise.all([
    Promise.allSettled(scopes.map(scope => core<ContentModelView[]>(`${CONTENT_MODELS_CORE_ROUTE}/${contentScopePath(scope.scope)}/models`, token!))),
    scopes.some(scope => scope.canDefine) ? siteLanguages() : null,
    systemModelActions(entry.user).canInspect ? systemContentModels(token!).catch(() => null) : [],
  ]);
  const rows: Row[] = scopes.map((scope, index) => {
    const settled = lists[index];
    return { scope, models: settled.status === "fulfilled" && Array.isArray(settled.value) ? settled.value : [], failed: settled.status === "rejected" };
  });
  const total = rows.reduce((sum, row) => sum + row.models.length, 0);
  return (
    <div className="space-y-6">
      <WorkspacePageHeading
        title={text("admin.content.models.heading")}
        description={text("admin.content.models.description")}
        actions={
          <>
            {languages && <ContentModelCreate scopes={scopes} languages={languages} />}
            <Button asChild variant="outline">
              <Link href={CONTENT_MODELS_PATH}><ArrowLeft />{text("admin.content.index.catalog")}</Link>
            </Button>
          </>
        }
      />
      {system === null && <Badge variant="destructive">{text("admin.content.system.loadfailure")}</Badge>}
      {system && system.length > 0 && <section className="rounded-lg border bg-card">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">{text("admin.content.system.heading")}</h2>
        <ul className="divide-y">
          {system.map(model => <li key={model.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
            <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <EntityIcon size="xs" icon={model.icon} />
              {contentLabel(model.label, locale)}
              <code className="text-xs font-normal text-muted-foreground">{model.key}</code>
            </span>
            <Button asChild size="sm" variant="ghost">
              <Link href={`${CONTENT_MODEL_LIST_PATH}/system/${encodeURIComponent(model.key)}`}>
                {text(model.canExtend ? "admin.content.system.extensions" : "admin.content.models.view")}
              </Link>
            </Button>
          </li>)}
        </ul>
      </section>}
      {total === 0 ? (
        <EmptyState icon={<Database />} title={text("admin.content.models.empty")} description={text("admin.content.models.emptyhint")} />
      ) : (
        <Table scrollLabel={text("admin.content.models.table")}>
          <TableHeader>
            <TableRow>
              <TableHead>{text("admin.content.models.scope")}</TableHead>
              <TableHead>{text("admin.content.models.key")}</TableHead>
              <TableHead>{text("admin.content.field.label")}</TableHead>
              <TableHead>{text("admin.content.definition.kind")}</TableHead>
              <TableHead>{text("admin.content.definition.status")}</TableHead>
              <TableHead>{text("admin.content.definition.revision")}</TableHead>
              <TableHead>{text("admin.content.definition.candidate")}</TableHead>
              <TableHead>{text("admin.content.access.public")}</TableHead>
              <TableHead className="text-right">{text("admin.ui.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.flatMap(row => row.failed ? (
              <TableRow key={`${row.scope.scope.kind}:${row.scope.scope.key}`}>
                <TableCell colSpan={9}>
                  {contentScopeName(row.scope.scope, scopes, siteLabel)}
                  <Badge variant="destructive" className="ml-2">{text("admin.content.models.scopefailed")}</Badge>
                </TableCell>
              </TableRow>
            ) : row.models.map(model => (
              <TableRow key={`${row.scope.scope.kind}:${row.scope.scope.key}:${model.modelKey}`}>
                <TableCell>{contentScopeName(row.scope.scope, scopes, siteLabel)}</TableCell>
                <TableCell className="font-mono text-xs">{model.modelKey}</TableCell>
                <TableCell><span className="flex items-center gap-2"><EntityIcon size="xs" icon={(model.active ?? model.candidate)?.menu.icon}
                  name={contentLabel((model.candidate ?? model.active)?.label, locale) || model.modelKey} />
                  {contentLabel((model.candidate ?? model.active)?.label, locale) || model.modelKey}</span></TableCell>
                <TableCell>{text(model.kind === "singleton" ? "admin.content.kind.singleton" : "admin.content.kind.multiple")}</TableCell>
                <TableCell><Badge variant={model.status === "active" ? "default" : "secondary"}>{text(`admin.content.status.${model.status}`)}</Badge></TableCell>
                <TableCell>{model.status === "candidate" ? text("admin.content.models.notactivated") : model.definitionRevision}</TableCell>
                <TableCell>{model.status === "candidate" ? text("admin.content.models.initial") : model.candidateDiffers ? (
                  <Badge variant="outline">{text("admin.content.models.pending")}</Badge>
                ) : text("admin.content.models.uptodate")}</TableCell>
                <TableCell>{text(model.isPublic ? "admin.content.field.publicvalue" : "admin.content.field.internalvalue")}</TableCell>
                <TableCell className="text-right">
                  <Button asChild variant="ghost" size="sm">
                    <Link href={contentModelPath(row.scope.scope, model.modelKey)}>
                      {text(row.scope.canDefine ? "admin.content.models.edit" : row.scope.canActivate || row.scope.canGrant ? "admin.content.models.manage" : "admin.content.models.view")}
                    </Link>
                  </Button>
                </TableCell>
              </TableRow>
            )))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
