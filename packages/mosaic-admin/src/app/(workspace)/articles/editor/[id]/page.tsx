import { redirect } from "next/navigation";
import { matches } from "@optimus/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { articleDetail, articleByGroup, categoryTree, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import { ArticleEditorForm } from "@/components/article-editor-form";

export const metadata = { title: "编辑文章" };

export default async function EditArticlePage({ params }: { params: Promise<{ id: string }> }) {
  const [{ t }, entry, { id }] = await Promise.all([dictionary(), requireAdmin(), params]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:content:read"))) return <StatusPanel t={t} kind="forbidden" />;

  let initial, categories, groupPeers;
  try {
    const token = (await sessionToken())!;
    [initial, categories] = await Promise.all([articleDetail(token, id), categoryTree(token)]);
    groupPeers = initial.translationGroup ? await articleByGroup(token, initial.translationGroup) : [];
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={`/articles/editor/${id}`} />;
  }

  return <ArticleEditorForm mode="edit" initial={initial} categories={categories.items} groupPeers={groupPeers} canWrite={entry.user.perms.some(p => matches(p, "platform:content:write"))} />;
}
