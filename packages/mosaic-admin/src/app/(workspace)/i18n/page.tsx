import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { i18nNamespaces, i18nListEntries, i18nListMissing, CoreError, siteLanguages } from "@/lib/core";
import { systemContentFields } from "@/lib/content-models";
import { SYSTEM_CONTENT_MODELS } from "@/lib/content-models-contract";
import { StatusPanel } from "@/components/status-panel";
import { I18nManager } from "@/components/i18n-manager";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.translations2") }; }

const PAGE_SIZE = 50;

export default async function I18nPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry, params, languages] = await Promise.all([dictionary(), requireAdmin(), searchParams, siteLanguages()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:i18n:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const namespace = typeof params.namespace === "string" ? params.namespace : "";
  const keyword = typeof params.keyword === "string" ? params.keyword : "";
  const locale = typeof params.locale === "string" ? params.locale : "";
  const page = Math.max(1, Number(params.page) || 1);

  let namespaces, extensionSchema;
  let entries = null;
  let missing = null;
  try {
    const token = (await sessionToken())!;
    [namespaces, extensionSchema] = await Promise.all([i18nNamespaces(token), systemContentFields(token, SYSTEM_CONTENT_MODELS.translations)]);
    if (namespace) {
      const calls: Promise<unknown>[] = [i18nListEntries(token, { namespace, page, pageSize: PAGE_SIZE, keyword: keyword || undefined })];
      if (locale) calls.push(i18nListMissing(token, namespace, locale));
      const [entriesResult, missingResult] = await Promise.all(calls);
      entries = entriesResult as Awaited<ReturnType<typeof i18nListEntries>>;
      missing = (missingResult as Awaited<ReturnType<typeof i18nListMissing>> | undefined) ?? null;
    }
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/i18n" />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:i18n:write"));
  return (
    <I18nManager
      t={t.i18nUi}
      enabledLanguages={languages.enabledLanguages}
      defaultLanguage={languages.defaultLanguage}
      namespaces={namespaces.namespaces}
      entries={entries}
      missing={missing}
      currentNamespace={namespace}
      currentKeyword={keyword}
      currentLocale={locale}
      extensionSchema={extensionSchema}
      canWrite={canWrite}
    />
  );
}
