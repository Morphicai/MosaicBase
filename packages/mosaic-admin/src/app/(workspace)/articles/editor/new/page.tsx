import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { categoryTree, siteLanguages, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import { ArticleEditorForm } from "@/components/article-editor-form";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.newarticle") }; }

export default async function NewArticlePage() {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:content:read"))) return <StatusPanel t={t} kind="forbidden" />;

  let categories;
  const languages = await siteLanguages();
  try { categories = (await categoryTree((await sessionToken())!)).items; }
  catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/articles/editor/new" />;
  }

  return <ArticleEditorForm mode="create" categories={categories} languages={languages} canWrite={entry.user.perms.some(p => matches(p, "platform:content:write"))} canReadMedia={entry.user.perms.some(p => matches(p, "platform:file:read"))} canUploadMedia={entry.user.perms.some(p => matches(p, "platform:file:write"))} />;
}
