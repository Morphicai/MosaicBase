"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LanguagePicker } from "@/components/language-picker";
import { draftField, MetadataFieldList, MetadataFieldValue, saveFields, type MetadataField } from "@/components/metadata-fields";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { SiteLanguages } from "@/lib/contracts";

export type MetadataSummary = { key: string; scope: string; title: string; revision: number; draftVersion: number; publishedVersion: number | null };
export type MetadataDetail = { address: string; revision: number; draftVersion: number; publishedVersion: number | null; content: {
  title: string; public: boolean; fields: Record<string, MetadataField>; shared: Record<string, unknown>; localized: Record<string, Record<string, unknown>>;
} };

const root = "/content-models/metadata";
const api = "/api/content/metadata/groups/";
const slug = /^[a-z][a-z0-9-]{0,39}(?:\.[a-z][a-z0-9-]{0,39}){0,3}$/;
const validScope = (scope: string) => scope === "shared" || /^app:[a-z][a-z0-9-]{0,49}$/.test(scope);

async function request<T>(path: string, method = "GET", input?: object): Promise<T> {
  const response = await fetch(api + path, { method, cache: "no-store", signal: AbortSignal.timeout(30000),
    ...(input && { body: JSON.stringify(input), headers: { "Content-Type": "application/json" } }) });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) throw new Error([value?.message, value?.position ?? value?.details?.position].filter(Boolean).join(" · ") || "HTTP " + response.status);
  return value;
}

export function MetadataWorkspace({ initial, languages, zh, canDefine, canWrite, canPublish, canUseMedia, canUpload, canManageAppScopes }: {
  initial?: MetadataDetail; languages: SiteLanguages; zh: boolean; canDefine: boolean; canWrite: boolean; canPublish: boolean;
  canUseMedia: boolean; canUpload: boolean; canManageAppScopes: boolean;
}) {
  const router = useRouter();
  const [entry, setEntry] = useState(initial);
  const [, initialScope, initialKey] = initial?.address.split("/") ?? [];
  const [key, setKey] = useState(initialKey ?? "");
  const [scope, setScope] = useState(initialScope ?? "shared");
  const [title, setTitle] = useState(initial?.content.title ?? "");
  const [isPublic, setPublic] = useState(initial?.content.public ?? false);
  const [fields, setFields] = useState(() => Object.entries(initial?.content.fields ?? {}).map(([name, schema]) => draftField(name, schema, name)));
  const [shared, setShared] = useState(initial?.content.shared ?? {});
  const [localized, setLocalized] = useState(initial?.content.localized ?? {});
  const [locale, setLocale] = useState(languages.defaultLanguage);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string }>();
  const t = (cn: string, en: string) => zh ? cn : en;
  const address = encodeURIComponent(scope) + "/" + encodeURIComponent(key);
  const values = Object.entries(entry?.content.fields ?? {});
  const disabled = busy || !slug.test(key) || !validScope(scope);
  const hasLocalizations = values.some(([, field]) => field.localized);
  const valuesDirty = !!entry && (JSON.stringify(shared) !== JSON.stringify(entry.content.shared) ||
    JSON.stringify(localized) !== JSON.stringify(entry.content.localized));

  function setValue(name: string, next: unknown, isLocalized: boolean) {
    const replace = (previous: Record<string, unknown>) => {
      const updated = { ...previous };
      if (next === undefined) delete updated[name];
      else updated[name] = next;
      return updated;
    };
    if (isLocalized) setLocalized(previous => ({ ...previous, [locale]: replace(previous[locale] ?? {}) }));
    else setShared(replace);
  }

  async function run(operation: "definition" | "values" | "publish" | "withdraw") {
    if (disabled) return;
    setMessage(undefined);
    setBusy(true);
    try {
      const input = { revision: entry?.revision ?? 0, commandId: crypto.randomUUID() };
      let definitions: ReturnType<typeof saveFields> | undefined;
      if (operation === "definition") {
        try { definitions = saveFields(fields); }
        catch (error) { throw new Error(t("检查字段键及选项是否有效且唯一。", "Check that field keys and options are valid and unique.") + " " + (error as Error).message); }
      }
      const content = operation === "definition" ? { title, public: isPublic && scope === "shared", fields: definitions } :
        operation === "values" ? { shared, localized: Object.fromEntries(Object.entries(localized).filter(([language]) =>
          languages.enabledLanguages.includes(language))) } : undefined;
      await request(address + "/" + operation, content ? "PUT" : "POST",
        { ...input, ...(content ? { content } : operation === "publish" ? { version: entry?.draftVersion } : {}) });
      if (!entry) {
        router.replace(root + "/" + address);
        return;
      }
      const next = await request<MetadataDetail>(address);
      setEntry(next);
      if (operation === "definition" || operation === "values") {
        setShared(next.content.shared);
        setLocalized(next.content.localized);
      }
      setMessage({ error: false, text: operation === "publish" ? t("已发布", "Published") : operation === "withdraw"
        ? t("已撤下", "Withdrawn") : t("已保存", "Saved") });
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error ? error.message : t("操作失败", "Could not save") });
    } finally { setBusy(false); }
  }

  function valueFields(localize: boolean) {
    return values.filter(([, field]) => !!field.localized === localize).map(([name, field]) =>
      <MetadataFieldValue key={name + (localize ? locale : "")} name={name} field={field} t={t}
        value={localize ? localized[locale]?.[name] : shared[name]} disabled={!canWrite || busy}
        media={{ browse: canUseMedia, upload: canUpload }} onChange={next => setValue(name, next, localize)} />);
  }

  return <div className="space-y-6">
    <div className="space-y-3">
      <Link href={root} className="inline-flex text-sm text-muted-foreground underline-offset-4 hover:underline">{t("返回元数据列表", "Back to metadata")}</Link>
      <WorkspacePageHeading title={entry ? entry.content.title : t("新建元数据", "New metadata")}
        description={entry ? [scope, key].join(" / ") : undefined}
        actions={entry && canPublish && <>
          <Button disabled={busy || valuesDirty || entry.draftVersion === entry.publishedVersion} onClick={() => run("publish")}>{t("发布草稿", "Publish draft")}</Button>
          {entry.publishedVersion && <Button variant="outline" disabled={busy} onClick={() => run("withdraw")}>{t("撤下", "Withdraw")}</Button>}
        </>} />
    </div>

    {entry && <Card><CardContent className="space-y-4 py-5">
      <h2 className="font-semibold">{t("填写内容", "Values")}</h2>
      {values.length === 0 ? <p className="text-sm text-muted-foreground">{t("还没有字段。", "No fields have been added.")}</p> : <>
        {valueFields(false)}
        {hasLocalizations && <div className="space-y-4 border-t pt-4">
          <LanguagePicker id="metadata-language" label={t("内容语言", "Content language")} tags={languages.enabledLanguages}
            value={locale} defaultLanguage={languages.defaultLanguage} onChange={setLocale} />
          {valueFields(true)}
        </div>}
        {canWrite && <Button type="button" variant="outline" disabled={busy} onClick={() => run("values")}>{t("保存值草稿", "Save value draft")}</Button>}
      </>}
      <p className="text-xs text-muted-foreground">{t("草稿版本", "Draft version")} {entry.draftVersion} · {t("已发布版本", "Published version")} {entry.publishedVersion ?? "—"}</p>
    </CardContent></Card>}

    {canDefine && <Card><CardContent className="space-y-4 py-5">
      <details open={entry ? undefined : true}>
        <summary className="cursor-pointer text-sm font-semibold">{t("字段设置", "Field settings")}</summary>
        <fieldset disabled={busy} className="space-y-4 pt-4">
          {!entry && <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">{t("稳定键", "Key")}
              <Input value={key} placeholder="brand.identity" onChange={event => setKey(event.target.value)} />
            </label>
            {canManageAppScopes && <label className="space-y-1 text-sm">{t("作用域", "Scope")}
              <Input value={scope} placeholder="shared" onChange={event => setScope(event.target.value)} />
            </label>}
          </div>}
          <label className="block space-y-1 text-sm">{t("显示名称", "Name")}
            <Input value={title} maxLength={200} onChange={event => setTitle(event.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={isPublic && scope === "shared"}
            disabled={scope !== "shared"} onChange={event => setPublic(event.target.checked)} />{t("允许公开读取此组", "Enable public reads for this group")}</label>
          {entry && <p className="text-sm text-muted-foreground">{t("修改字段设置会从新草稿移除不再符合定义的值。", "Changes to field settings remove values that no longer match the new draft definition.")}</p>}
          <MetadataFieldList fields={fields} onChange={setFields} t={t} />
          {valuesDirty && <p className="text-sm text-muted-foreground">{t("先保存内容草稿，再保存字段设置。", "Save the values draft before changing field settings.")}</p>}
          <Button type="button" variant={entry ? "outline" : "default"} disabled={disabled || valuesDirty || !title.trim()} onClick={() => run("definition")}>
            {entry ? t("保存字段设置", "Save field settings") : t("创建元数据", "Create metadata")}
          </Button>
        </fieldset>
      </details>
    </CardContent></Card>}
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{message.text}</p>}
  </div>;
}
