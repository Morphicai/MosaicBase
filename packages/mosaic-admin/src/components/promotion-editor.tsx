"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { RichContentReference, RichContentPreview } from "@/components/editor/rich-content-reference";
import { ContentReferenceField } from "@/components/content-reference-field";
import { MetadataPreviewValue } from "@/components/editor/metadata-preview";
import type { ReferenceTarget } from "@/lib/content-references";
import { useMetadataPreview } from "@/lib/metadata-references-client";
import { LanguagePicker } from "@/components/language-picker";
import { useInterfaceLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SiteLanguages } from "@/lib/contracts";
import { changeMetadataReference, type MetadataReferences } from "@/lib/content-references";
import type { ContentReferenceValue } from "@mosaic-base/site-contract";

export type PromotionSummary = { key: string; revision: number; draftVersion: number; publishedVersion?: number | null };
type Translation = { title?: string; actionLabel?: string; body?: string };
type Content = { note?: string; actionHref?: string; translations: Record<string, Translation>; metadataReferences?: MetadataReferences };
export type PromotionDetails = PromotionSummary & { content: Content };
type Operation = "draft" | "publish" | "withdraw";

export function PromotionEditor({ rows, initial, languages, canWrite, canPublish }: {
  rows: PromotionSummary[]; initial?: PromotionDetails; languages: SiteLanguages; canWrite: boolean; canPublish: boolean;
}) {
  const zh = useInterfaceLocale() === "zh-CN";
  const router = useRouter();
  const [key, setKey] = useState(initial?.key ?? "");
  const [saved, setSaved] = useState<PromotionSummary | undefined>(initial);
  const [values, setValues] = useState<Content>(initial?.content ?? { translations: {} });
  const [language, setLanguage] = useState(languages.defaultLanguage);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [savedValues, setSavedValues] = useState(initial?.content);
  const attempt = useRef<{ intent: string; commandId: string } | undefined>(undefined);
  const translation = values.translations[language] ?? {};
  const previewLanguage = savedValues?.translations[language] ? language : languages.defaultLanguage;
  const previewValue = savedValues?.translations[previewLanguage];
  const referencePath = (name: keyof Translation) => `translations.${language}.${name}`;
  const disabled = busy || !canWrite;
  const target = (path: string, field: ReferenceTarget["field"], locale = language): ReferenceTarget => ({ path, field, locale, languages: languages.enabledLanguages });

  function change(name: keyof Translation, value: string) {
    setDirty(true);
    setValues(current => ({ ...current, translations: { ...current.translations, [language]: { ...current.translations[language], [name]: value } } }));
  }
  function changeReference(path: string, value?: ContentReferenceValue) {
    setDirty(true);
    setValues(current => ({
      ...current, metadataReferences: changeMetadataReference(current.metadataReferences, path, value),
      ...(path.startsWith("translations.") && !Object.hasOwn(current.translations, language) ? { translations: { ...current.translations, [language]: {} } } : {}),
    }));
  }

  async function run(operation: Operation) {
    const revision = saved?.revision ?? 0;
    const content = { ...values, translations: Object.fromEntries(Object.entries(values.translations).filter(([locale]) => languages.enabledLanguages.includes(locale))) };
    const payload = operation === "draft" ? { revision, content }
      : operation === "publish" ? { revision, version: saved?.draftVersion } : { revision };
    const intent = JSON.stringify([operation, key, payload]);
    if (attempt.current?.intent !== intent) attempt.current = { intent, commandId: crypto.randomUUID() };
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(`/api/content/promotions/${encodeURIComponent(key)}/${operation}`, {
        method: operation === "draft" ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, commandId: attempt.current.commandId }),
      });
      if (response.status === 409) throw new Error(zh ? "内容已变化，请重新打开后再提交。" : "The record changed. Reopen it before saving.");
      if (!response.ok) throw new Error(zh ? "操作失败。请检查默认语言的标题、正文和链接。" : "The operation failed. Check the default-language title, body and links.");
      const result: PromotionSummary & { content?: Content } = await response.json();
      if (result.content) { setSavedValues(result.content); setValues(result.content); }
      setSaved(result);
      setDirty(false);
      setPreview(false);
      setMessage(operation === "draft" ? (zh ? "草稿已保存" : "Draft saved") : operation === "publish" ? (zh ? "已发布" : "Published") : (zh ? "已撤下" : "Withdrawn"));
      if (operation === "draft" && !saved) router.replace(`/content-models/promotions?key=${encodeURIComponent(key)}`);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid gap-5 md:grid-cols-[14rem_minmax(0,1fr)]">
    <nav aria-label={zh ? "推广说明列表" : "Promotion records"} className="flex flex-col gap-2">
      {canWrite && <Button asChild variant="outline"><Link href="/content-models/promotions?create=1">{zh ? "新建推广说明" : "New promotion"}</Link></Button>}
      {rows.map(row => <Button key={row.key} asChild variant={row.key === key ? "secondary" : "ghost"} className="justify-start">
        <Link href={`/content-models/promotions?key=${encodeURIComponent(row.key)}`}>{row.key}</Link>
      </Button>)}
    </nav>
    <Card>
      <CardContent className="space-y-4 pt-5">
        <div className="space-y-2">
          <Label htmlFor="promotion-key">{zh ? "记录键" : "Record key"}</Label>
          <Input id="promotion-key" value={key} placeholder="trial-offer" disabled={!!saved || busy || !canWrite}
            onChange={event => setKey(event.target.value)} />
        </div>
        <div className="max-w-80">
          <LanguagePicker label={zh ? "内容语言" : "Content language"} tags={languages.enabledLanguages} value={language}
            defaultLanguage={languages.defaultLanguage} disabled={busy} onChange={setLanguage} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="promotion-title">{zh ? "标题" : "Title"}</Label>
          <ContentReferenceField key={referencePath("title")} target={target(referencePath("title"), { type: "text", maxLength: 500, required: language === languages.defaultLanguage })}
            reference={values.metadataReferences?.[referencePath("title")]} onReferenceChange={next => changeReference(referencePath("title"), next)}
            directText={translation.title || ""} disabled={disabled}>
            <Input id="promotion-title" value={translation.title || ""} disabled={disabled} onChange={event => change("title", event.target.value)} />
          </ContentReferenceField>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">{zh ? "正文" : "Body"}</p>
          <RichContentReference key={referencePath("body")} target={target(referencePath("body"), { type: "richText", required: language === languages.defaultLanguage })}
            reference={values.metadataReferences?.[referencePath("body")]} onReferenceChange={next => changeReference(referencePath("body"), next)}
            value={translation.body || ""} disabled={disabled} onChange={value => change("body", value)} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="promotion-label">{zh ? "按钮文字" : "Button label"}</Label>
            <ContentReferenceField key={referencePath("actionLabel")} target={target(referencePath("actionLabel"), { type: "text", maxLength: 200 })}
              reference={values.metadataReferences?.[referencePath("actionLabel")]} onReferenceChange={next => changeReference(referencePath("actionLabel"), next)}
              directText={translation.actionLabel || ""} disabled={disabled}>
              <Input id="promotion-label" value={translation.actionLabel || ""} disabled={disabled} onChange={event => change("actionLabel", event.target.value)} />
            </ContentReferenceField>
          </div>
          <div className="space-y-2">
            <Label htmlFor="promotion-link">{zh ? "按钮链接（共享）" : "Button link (shared)"}</Label>
            <ContentReferenceField target={target("actionHref", { type: "link" })}
              reference={values.metadataReferences?.actionHref} onReferenceChange={next => changeReference("actionHref", next)}
              directText={values.actionHref || ""} disabled={disabled}>
              <Input id="promotion-link" value={values.actionHref || ""} disabled={disabled}
                onChange={event => { setDirty(true); setValues({ ...values, actionHref: event.target.value }); }} />
            </ContentReferenceField>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="promotion-note">{zh ? "内部备注" : "Internal note"}</Label>
          <Input id="promotion-note" value={values.note || ""} disabled={busy || !canWrite}
            onChange={event => { setDirty(true); setValues({ ...values, note: event.target.value }); }} />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="text-sm">{message}</p>}
        <div className="flex flex-wrap gap-2">
          {canWrite && <Button variant="outline" disabled={busy || !/^[a-z][a-z0-9-]{1,78}[a-z0-9]$/.test(key)} onClick={() => void run("draft")}>{zh ? "保存草稿" : "Save draft"}</Button>}
          {!!saved && <Button variant="outline" disabled={busy || dirty || !savedValues} onClick={() => setPreview(!preview)}>{zh ? "预览草稿" : "Preview draft"}</Button>}
          {canPublish && <Button disabled={busy || dirty || !saved || saved.draftVersion === saved.publishedVersion} onClick={() => void run("publish")}>{zh ? "发布草稿" : "Publish draft"}</Button>}
          {canPublish && !!saved?.publishedVersion && <Button variant="outline" disabled={busy} onClick={() => void run("withdraw")}>{zh ? "撤下" : "Withdraw"}</Button>}
        </div>
        {preview && previewValue && <PromotionPreview locale={previewLanguage} translation={previewValue} references={savedValues?.metadataReferences} />}
      </CardContent>
    </Card>
  </div>;
}

function PromotionPreview({ locale, translation, references }: { locale: string; translation: Translation; references?: MetadataReferences }) {
  const titlePath = `translations.${locale}.title`;
  const bodyPath = `translations.${locale}.body`;
  const title = useMetadataPreview({ path: titlePath, field: { type: "text" }, locale }, references?.[titlePath]);
  return <section className="space-y-2 rounded-lg border p-4">
    <h2 className="font-semibold"><MetadataPreviewValue value={references?.[titlePath] ? title.value : translation.title} /></h2>
    <RichContentPreview target={{ path: bodyPath, field: { type: "richText" }, locale }} value={references?.[bodyPath] ?? translation.body ?? ""} />
  </section>;
}
