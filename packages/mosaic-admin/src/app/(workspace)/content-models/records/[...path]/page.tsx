import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusPanel } from "@/components/status-panel";
import { contentFailurePanel } from "@/components/content-page-state";
import { ContentRecordEditor } from "@/components/content-record-editor";
import { ContentRecordsManager } from "@/components/content-records-manager";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import {
  CONTENT_MODELS_PATH, CONTENT_MODELS_CORE_ROUTE, SINGLETON_RECORD_KEY, contentLabel, contentModelPath, contentRecordsPath, contentScopeName, contentScopePath, parseContentTarget,
  type ContentMenuItem, type ContentModelView, type ContentRecordEditorState, type ContentRecordEnvelope, type ContentRecordPage, type ContentScopeView,
} from "@/lib/content-models-contract";
import { canManageContentScope, contentMenus, contentModelsEnabled, contentScopes } from "@/lib/content-models";
import { CoreError, core, siteLanguages } from "@/lib/core";
import type { SiteLanguages } from "@/lib/contracts";
import { dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
import { requireAdmin, sessionToken } from "@/lib/session";

type Query = Promise<Record<string, string | string[] | undefined>>;

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : Array.isArray(value) ? value[0] : undefined;
}

/**
 * 一个内容模型的记录页：单条模型直接是表单，多条模型是带筛选与分页的列表。
 * 菜单是可见性的唯一来源——不在菜单里的模型（未启用或没有读权限）当作页面不存在；
 * 能否写入同样取自菜单条目，页面不按权限码自行放宽。
 */
export default async function ContentRecordsPage({ params, searchParams }: { params: Promise<{ path: string[] }>; searchParams: Query }) {
  if (!contentModelsEnabled()) notFound();
  const [{ t, locale }, entry, token, { path }, query] = await Promise.all([dictionary(), requireAdmin(), sessionToken(), params, searchParams]);
  if (!entry.user) return <StatusPanel t={t} retry={CONTENT_MODELS_PATH} />;
  const text = interfaceText(t);
  const target = parseContentTarget(Array.isArray(path) ? path : []);
  if (!target) notFound();
  const pagePath = contentRecordsPath(target.scope, target.modelKey);
  const route = `${CONTENT_MODELS_CORE_ROUTE}/${contentScopePath(target.scope)}/models/${encodeURIComponent(target.modelKey)}`;
  let item: ContentMenuItem | undefined;
  let scopes: ContentScopeView[] = [];
  let languages: SiteLanguages | undefined;
  try {
    const [groups, list, langs] = await Promise.all([contentMenus(token!), contentScopes(token!), siteLanguages()]);
    scopes = list;
    languages = langs;
    item = groups.flatMap(group => group.items).find(entry => entry.scope.kind === target.scope.kind && entry.scope.key === target.scope.key && entry.modelKey === target.modelKey);
  } catch (error) {
    return contentFailurePanel(t, error);
  }
  if (!item || !languages) notFound();
  const scopeName = contentScopeName(target.scope, scopes, text("admin.content.scope.site"));
  const canManage = canManageContentScope(scopes.find(entry => entry.scope.kind === target.scope.kind && entry.scope.key === target.scope.key));
  const actions = (
    <>
      {item.canWrite && item.kind === "multiple" && (
        <Button asChild>
          <Link href={`${pagePath}?new=1`}><Plus />{text("admin.content.records.create")}</Link>
        </Button>
      )}
      {canManage && <Button asChild variant="outline">
        <Link href={contentModelPath(target.scope, target.modelKey)}><Settings2 />{text("admin.content.records.definition")}</Link>
      </Button>}
      <Button asChild variant="outline">
        <Link href={CONTENT_MODELS_PATH}><ArrowLeft />{text("admin.content.index.catalog")}</Link>
      </Button>
    </>
  );

  if (item.kind === "singleton") {
    let envelope: ContentRecordEnvelope;
    try {
      envelope = await core<ContentRecordEnvelope>(`${route}/records/${SINGLETON_RECORD_KEY}`, token!);
    } catch (error) {
      return contentFailurePanel(t, error);
    }
    return (
      <div className="space-y-6">
        <WorkspacePageHeading
          title={contentLabel(envelope.model.label, locale) || target.modelKey}
          description={text("admin.content.records.scopehint", { scope: scopeName })}
          actions={actions}
        />
        <Card>
          <CardContent>
            <ContentRecordEditor scope={target.scope} model={envelope.model} record={envelope.record} languages={languages} canWrite={item.canWrite} />
          </CardContent>
        </Card>
      </div>
    );
  }

  let page: ContentRecordPage;
  let listColumns: string[] = [];
  try {
    // 列表列来自生效定义；模型结构读不到时只退成「没有附加列」，不影响记录本身的读写。
    const [records, model] = await Promise.allSettled([
      core<ContentRecordPage>(`${route}/records?state=visible&limit=20`, token!),
      core<ContentModelView>(route, token!),
    ]);
    if (records.status === "rejected") throw records.reason;
    page = records.value;
    listColumns = model.status === "fulfilled" ? model.value.active?.listColumns ?? [] : [];
  } catch (error) {
    return contentFailurePanel(t, error);
  }
  // 查询参数可以预先打开新建或编辑器，让深链接、刷新后的首屏与点击后的界面一致。
  // 只有读取权限的账号也能用 ?edit=<记录键> 打开一条记录：编辑器按 canWrite 进入只读。
  let initialEditor: ContentRecordEditorState = null;
  const editKey = single(query.edit);
  if (item.canWrite && single(query.new) === "1") initialEditor = { mode: "create" };
  else if (editKey) {
    try {
      const envelope = await core<ContentRecordEnvelope>(`${route}/records/${encodeURIComponent(editKey)}`, token!);
      if (envelope.record) initialEditor = { mode: "edit", record: envelope.record };
    } catch (error) {
      if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    }
  }
  return (
    <div className="space-y-6">
      <WorkspacePageHeading
        title={contentLabel(page.model.label, locale) || target.modelKey}
        description={text("admin.content.records.scopehint", { scope: scopeName })}
        actions={actions}
      />
      <ContentRecordsManager scope={target.scope} modelKey={target.modelKey} listColumns={listColumns} initial={page} languages={languages} canWrite={item.canWrite} initialEditor={initialEditor} />
    </div>
  );
}
