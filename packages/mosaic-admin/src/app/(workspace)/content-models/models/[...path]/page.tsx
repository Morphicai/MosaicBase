import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Rows3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPanel } from "@/components/status-panel";
import { contentFailurePanel } from "@/components/content-page-state";
import { ContentModelManager } from "@/components/content-model-manager";
import { SystemContentModelEditor } from "@/components/system-content-model-editor";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import {
  CONTENT_MODEL_LIST_PATH, CONTENT_MODELS_PATH, CONTENT_MODELS_CORE_ROUTE, contentLabel, contentRecordsPath, contentScopeName, contentScopePath, parseContentTarget,
  type ContentGrantRow, type ContentModelView, type ContentScopeView,
} from "@/lib/content-models-contract";
import { contentModelsEnabled, contentScopes, systemContentModels, systemModelActions } from "@/lib/content-models";
import { CoreError, core, siteLanguages } from "@/lib/core";
import { dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
import { requireAdmin, sessionToken } from "@/lib/session";

type Query = Promise<Record<string, string | string[] | undefined>>;

/**
 * 一个内容模型的管理页：候选定义、确认版本、公开范围与适用权限。
 * 可执行的动作取自 Core 给出的作用域能力，Admin 不按权限码自行放宽。
 */
export default async function ContentModelPage({ params, searchParams }: { params: Promise<{ path: string[] }>; searchParams: Query }) {
  if (!contentModelsEnabled()) notFound();
  const [{ t, locale }, entry, token, { path }, query, languages] = await Promise.all([dictionary(), requireAdmin(), sessionToken(), params, searchParams, siteLanguages()]);
  if (!entry.user) return <StatusPanel t={t} retry={CONTENT_MODELS_PATH} />;
  const text = interfaceText(t);
  if (path.length === 2 && path[0] === "system") {
    const { canDefine, canActivate, canInspect } = systemModelActions(entry.user);
    if (!canInspect) notFound();
    let models;
    try { models = await systemContentModels(token!); }
    catch (error) { return contentFailurePanel(t, error); }
    const system = models.find(model => model.key === path[1]);
    if (!system) notFound();
    return <div className="space-y-5">
      <WorkspacePageHeading title={contentLabel(system.label, locale)} description={text("admin.content.system.hint")}
        actions={<Button variant="outline" asChild><Link href={CONTENT_MODEL_LIST_PATH}>{text("admin.content.models.heading")}</Link></Button>} />
      <section className="space-y-3 rounded-lg border bg-card p-5">
        <h2 className="font-semibold">{text("admin.content.system.locked")}</h2>
        <ul className="flex flex-wrap gap-2">{system.lockedFields.map(field =>
          <li className="rounded border px-2 py-1 font-mono text-xs" key={field}>{field}</li>)}</ul>
      </section>
      {system.canExtend && <SystemContentModelEditor key={system.candidateRevision} initial={system} languages={languages}
        canDefine={canDefine} canActivate={canActivate} />}
    </div>;
  }
  const target = parseContentTarget(Array.isArray(path) ? path : []);
  if (!target) notFound();
  const scopePath = contentScopePath(target.scope);
  let model: ContentModelView;
  let scopes: ContentScopeView[];
  try {
    [model, scopes] = await Promise.all([
      core<ContentModelView>(`${CONTENT_MODELS_CORE_ROUTE}/${scopePath}/models/${encodeURIComponent(target.modelKey)}`, token!),
      contentScopes(token!),
    ]);
  } catch (error) {
    if (error instanceof CoreError && error.status === 404) notFound();
    return contentFailurePanel(t, error);
  }
  const ability = scopes.find(item => item.scope.kind === target.scope.kind && item.scope.key === target.scope.key);
  const canGrant = ability?.canGrant === true;
  // 授权清单只在有权分配时读取；读不到时把授权区标成读取失败，不影响候选定义与公开范围。
  let grants: ContentGrantRow[] | null = [];
  if (canGrant) {
    try {
      grants = await core<ContentGrantRow[]>(`${CONTENT_MODELS_CORE_ROUTE}/${scopePath}/grants?modelKey=${encodeURIComponent(target.modelKey)}`, token!);
    } catch (error) {
      if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
      grants = null;
    }
  }
  return (
    <div className="space-y-6">
      <WorkspacePageHeading
        title={contentLabel((model.candidate ?? model.active)?.label, locale) || model.modelKey}
        description={text("admin.content.model.description", { key: model.modelKey, scope: contentScopeName(target.scope, scopes, text("admin.content.scope.site")) })}
        actions={
          <>
            <Button asChild>
              <Link href={contentRecordsPath(target.scope, model.modelKey)}><Rows3 />{text("admin.content.model.records")}</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={CONTENT_MODEL_LIST_PATH}><ArrowLeft />{text("admin.content.models.heading")}</Link>
            </Button>
          </>
        }
      />
      <ContentModelManager
        scope={target.scope}
        model={model}
        languages={languages}
        grants={grants}
        canDefine={ability?.canDefine === true}
        canActivate={ability?.canActivate === true}
        canGrant={canGrant}
        initialTab={query.tab === "access" ? "access" : "definition"}
      />
    </div>
  );
}
