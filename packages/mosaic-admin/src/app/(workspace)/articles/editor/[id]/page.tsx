import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { articleDetail, articleByGroup, categoryTree, siteLanguages, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import { ArticleEditorForm } from "@/components/article-editor-form";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.editarticle") }; }

export default async function EditArticlePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry, { id }, query] = await Promise.all([dictionary(), requireAdmin(), params, searchParams]);
  const text = interfaceText(t);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:content:read"))) return <StatusPanel t={t} kind="forbidden" />;

  let initial, categories, groupPeers;
  const languages = await siteLanguages();
  try {
    const token = (await sessionToken())!;
    [initial, categories] = await Promise.all([articleDetail(token, id), categoryTree(token)]);
    groupPeers = initial.translationGroup ? await articleByGroup(token, initial.translationGroup) : [];
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={`/articles/editor/${id}`} />;
  }

  return <ArticleEditorForm mode="edit" initial={initial} categories={categories.items} groupPeers={groupPeers} languages={languages} initialNotice={query.translation === "created" ? text("admin.ui.translationdraftcreatedtranslatethecopiedtitle") : ""} canWrite={entry.user.perms.some(p => matches(p, "platform:content:write"))} canReadMedia={entry.user.perms.some(p => matches(p, "platform:file:read"))} canUploadMedia={entry.user.perms.some(p => matches(p, "platform:file:write"))} />;
}
