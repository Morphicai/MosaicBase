"use client";

import { ContentFields } from "../../../content-ui/src";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Loader2, Save } from "lucide-react";
import { ContentFeedback, contentNotice, type ContentNotice } from "@/components/content-feedback";
import { contentFieldIssueKey, contentRequest, isStaleFailure, type ContentFailure } from "@/components/content-request";
import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ContentFieldControl, ContentMediaPreview, metadataField } from "@/components/content-field-control";
import { ContentReferenceField } from "@/components/content-reference-field";
import { MediaPicker } from "@/components/media-picker";
import { Label } from "@/components/ui/label";
import { LanguagePicker } from "@/components/language-picker";
import type { MediaPick, SiteLanguages } from "@/lib/contracts";
import { changeMetadataReference, isContentReference, sameEditorValue, type MetadataReferences } from "@/lib/content-references";
import {
    SINGLETON_RECORD_KEY,
    contentLabel,
    contentMediaKind,
    contentScopePath,
    type ContentFieldDefinition,
    type ContentListModelView,
    type ContentRecordView,
    type ContentRecordEnvelope,
    type ContentSaveResult,
    type ContentScope,
    type ContentValue,
    type ContentDisplayValue,
    type ContentValues,
} from "@/lib/content-models-contract";

type Props = {
    scope: ContentScope;
    model: ContentListModelView;
    /** 为空表示这一项还没有内容：保存即创建。 */
    record: ContentRecordView | null;
    languages: SiteLanguages;
    canWrite: boolean;
    /** 保存成功后通知页面（多条模型用它刷新列表）。 */
    onSaved?: (result: ContentSaveResult) => void;
};

function directValue(value: unknown): string {
    return ["number", "boolean", "string"].includes(typeof value) ? String(value) : "";
}

function sharedDrafts(fields: ContentFieldDefinition[], values: ContentValues | null): Record<string, string> {
    return Object.fromEntries(fields.map(field => [field.key, directValue(values?.shared[field.key])]));
}

function localizedDrafts(fields: ContentFieldDefinition[], languages: string[], values: ContentValues | null): Record<string, Record<string, string>> {
    return Object.fromEntries(languages.map(language => [language, Object.fromEntries(fields.map(field => [field.key, directValue(values?.localized[language]?.[field.key])]))]));
}

function recordReferences(values: ContentValues | null): MetadataReferences {
    if (!values) return {};
    const entries = [...Object.entries(values.shared), ...Object.entries(values.localized).flatMap(([language, fields]) =>
        Object.entries(fields).map(([key, value]) => [`localized.${language}.${key}`, value] as const))];
    return Object.fromEntries(entries.filter((entry): entry is [string, MetadataReferences[string]] => isContentReference(entry[1])));
}

/** 输入框里的文字到字段值：空白一律视为未填写，数字和链接去掉首尾空白。 */
function toValue(field: ContentFieldDefinition, draft: string): ContentValue | null {
    if (field.type === "boolean") return draft === "" ? null : draft === "true";
    if (field.type === "number") return draft.trim() === "" ? null : Number(draft.trim());
    const value = field.type === "text" || field.type === "textarea" ? draft : draft.trim();
    return value.trim() === "" ? null : value;
}

/**
 * 单条与多条记录共用的表单。表单只提交相对它拿到的版本发生变化的字段（Core 的补丁语义是合并），
 * 并始终带上表单展示时的定义版本与记录版本：版本落后时 Core 拒绝保存，这里提示重新加载，不替调用方续写。
 */
export function ContentRecordEditor({ scope, model, record, languages, canWrite, onSaved }: Props) {
    const text = useInterfaceText();
    const locale = useInterfaceLocale();
    const uid = useId();
    const singleton = model.kind === "singleton";
    const sharedFields = model.fields.filter(field => !field.localized);
    const localizedFields = model.fields.filter(field => field.localized);
    const enabled = languages.enabledLanguages;
    const available = [...new Set([...enabled, ...Object.keys(record?.values.localized ?? {})])];
    const modelPath = `${contentScopePath(scope)}/models/${encodeURIComponent(model.modelKey)}`;
    const target = `${modelPath}/records`;

    const [baseline, setBaseline] = useState<ContentValues | null>(record?.values ?? null);
    const [exists, setExists] = useState(record !== null);
    const [revision, setRevision] = useState<number | null>(record?.revision ?? null);
    const [recordKey, setRecordKey] = useState(record?.recordKey ?? "");
    const [shared, setShared] = useState<Record<string, string>>(() => sharedDrafts(sharedFields, record?.values ?? null));
    const [localized, setLocalized] = useState<Record<string, Record<string, string>>>(() => localizedDrafts(localizedFields, available, record?.values ?? null));
    const [references, setReferences] = useState(() => recordReferences(record?.values ?? null));
    const [tab, setTab] = useState(() => (enabled.includes(locale) ? locale : enabled.includes(languages.defaultLanguage) ? languages.defaultLanguage : enabled[0] ?? ""));
    const [busy, setBusy] = useState(false);
    const [stale, setStale] = useState(false);
    const [failure, setFailure] = useState<ContentFailure | null>(null);
    const [notice, setNotice] = useState<ContentNotice>(null);
    const [mediaPicker, setMediaPicker] = useState<{ kind: NonNullable<ReturnType<typeof contentMediaKind>>; onPick: (item: MediaPick) => void } | null>(null);
    const [previews, setPreviews] = useState<Record<string, ContentDisplayValue>>({});
    const [chosenPreviews, setChosenPreviews] = useState<Record<string, ContentDisplayValue>>({});

    const disabled = busy || stale || !canWrite;
    const canEditLanguage = enabled.includes(tab);
    const readKey = singleton ? SINGLETON_RECORD_KEY : recordKey;
    const previewLocale = enabled.includes(tab) ? tab : languages.defaultLanguage;
    const needsPreview = model.fields.some(field => contentMediaKind(field.type));

    useEffect(() => {
        if (!exists || !readKey || !needsPreview || !previewLocale) return;
        let active = true;
        setPreviews({});
        contentRequest<ContentRecordEnvelope>(`${target}/${encodeURIComponent(readKey)}?locale=${encodeURIComponent(previewLocale)}`)
            .then(result => { if (active) setPreviews(result.resolved?.data ?? {}); }, () => { if (active) setPreviews({}); });
        return () => { active = false; };
    }, [exists, needsPreview, previewLocale, readKey, revision, target]);

    function localizedKey(language: string, key: string): string {
        return `localized.${language}.${key}`;
    }

    function fieldError(target: string): ReactNode {
        const issue = failure?.fields[target];
        return issue ? <p role="alert" className="text-sm text-destructive">{text(contentFieldIssueKey(issue))}</p> : null;
    }

    /** 相对基线的变化；未改动的字段不发送，所以表单没有展示的语言或字段不会被这里覆盖。 */
    function patch(): { values: ContentValues; issue?: { key: string } } {
        const values: ContentValues = { shared: {}, localized: {} };
        for (const field of sharedFields) {
            const value = references[field.key] ?? toValue(field, shared[field.key] ?? "");
            if (field.type === "number" && typeof value === "number" && Number.isNaN(value)) return { values, issue: { key: field.key } };
            if (!sameEditorValue(value, baseline?.shared[field.key] ?? null)) values.shared[field.key] = value;
        }
        for (const language of enabled) {
            const bucket: ContentValues["localized"][string] = {};
            for (const field of localizedFields) {
                const raw = references[localizedKey(language, field.key)] ?? localized[language]?.[field.key] ?? "";
                if (!sameEditorValue(raw, baseline?.localized[language]?.[field.key] ?? "")) bucket[field.key] = raw;
            }
            if (Object.keys(bucket).length > 0) values.localized[language] = bucket;
        }
        return { values };
    }

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        const key = singleton ? SINGLETON_RECORD_KEY : recordKey.trim();
        if (!key) {
            setNotice(null);
            setFailure({ code: "CONTENT_RECORD_KEY_INVALID", fields: { recordKey: "REQUIRED" }, reason: "" });
            return;
        }
        const { values, issue } = patch();
        if (issue) {
            setNotice(null);
            setFailure({ code: "CONTENT_FIELDS_INVALID", fields: { [issue.key]: "NUMBER" }, reason: "" });
            return;
        }
        const updating = exists;
        setBusy(true);
        setFailure(null);
        setNotice(null);
        try {
            const result = await contentRequest<ContentSaveResult>(updating ? `${target}/${encodeURIComponent(key)}` : target, updating ? "PUT" : "POST", {
                ...(updating ? {} : { recordKey: key }),
                values,
                expectedDefinitionRevision: model.definitionRevision,
                ...(revision !== null ? { expectedRevision: revision } : {}),
            });
            if (!result.record) throw { code: "unavailable", fields: {}, reason: "" };
            setBaseline(result.record.values);
            setRecordKey(result.record.recordKey);
            setShared(sharedDrafts(sharedFields, result.record.values));
            setLocalized(localizedDrafts(localizedFields, available, result.record.values));
            setReferences(recordReferences(result.record.values));
            setChosenPreviews({});
            setRevision(result.record.revision);
            setExists(true);
            setNotice(contentNotice(`admin.content.editor.${result.outcome}`));
            onSaved?.(result);
        } catch (error) {
            const next = error as ContentFailure;
            setFailure(next);
            if (isStaleFailure(next.code)) setStale(true);
        } finally {
            setBusy(false);
        }
    }

    function fieldBlock(field: ContentFieldDefinition, address: string, value: string, onChange: (next: string) => void, locked = disabled): ReactNode {
        const id = `${uid}-${address}`;
        const kind = contentMediaKind(field.type);
        const sameValue = value === (field.localized ? baseline?.localized[tab]?.[field.key] : baseline?.shared[field.key]);
        const preview = Object.hasOwn(chosenPreviews, address) ? chosenPreviews[address]
            : sameValue && Object.hasOwn(previews, field.key) ? previews[field.key] : undefined;
        return (
            <div key={address} className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                    <Label htmlFor={id}>{contentLabel(field.label, locale)}</Label>
                    {field.required && <span className="text-xs text-muted-foreground">{text("admin.content.editor.required")}</span>}
                    {!field.public && <Badge variant="outline">{text("admin.content.editor.internal")}</Badge>}
                </div>
                <ContentReferenceField target={{ path: address, field: metadataField(field), locale: previewLocale, languages: enabled,
                    modelKey: model.modelKey, ...(scope.kind === "app" && { appKey: scope.key }) }}
                    reference={references[address]} onReferenceChange={next => setReferences(current => changeMetadataReference(current, address, next))}
                    directText={value} multiline={field.type === "textarea"} disabled={locked}>
                {kind ? <div id={id} className="flex flex-wrap items-center gap-2">
                    {value && (preview !== undefined ? <ContentMediaPreview value={preview} /> : <code className="break-all text-xs">{value}</code>)}
                    <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => setMediaPicker({
                        kind, onPick: item => {
                            onChange(item.fileKey);
                            setChosenPreviews(current => ({ ...current, [address]: { url: item.url, mimeType: item.mimeType, name: item.alt ?? "" } }));
                        },
                    })}>{text("admin.ui.choosemedia")}</Button>
                    {value && !locked && <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")}>{text("admin.content.builder.remove")}</Button>}
                </div> : <ContentFieldControl field={field} id={id} value={value} onChange={onChange} disabled={locked} />}
                </ContentReferenceField>
                {fieldError(address)}
            </div>
        );
    }

    return (
        <form onSubmit={submit} className="space-y-6">
            {!singleton && !exists && (
                <div className="space-y-2">
                    <Label htmlFor={`${uid}-recordKey`}>{text("admin.content.editor.recordkey")}</Label>
                    <Input id={`${uid}-recordKey`} value={recordKey} onChange={event => setRecordKey(event.target.value)} maxLength={100} disabled={disabled} />
                    <p className="text-xs text-muted-foreground">{text("admin.content.editor.keyhint")}</p>
                    {fieldError("recordKey")}
                </div>
            )}
            {sharedFields.length > 0 && <div className="space-y-6"><ContentFields fields={sharedFields} render={field => fieldBlock(field, field.key, shared[field.key] ?? "", next => setShared({ ...shared, [field.key]: next }))} /></div>}
            {localizedFields.length > 0 && tab && (
                <section className="space-y-4">
                    {available.length > 1 && <div className="max-w-80 space-y-1.5">
                        <Label htmlFor={`${uid}-language`}>{text("admin.site.languagechoose")}</Label>
                        <LanguagePicker id={`${uid}-language`} label={text("admin.site.languagechoose")} tags={available}
                            value={tab} onChange={setTab} enabled={enabled} defaultLanguage={languages.defaultLanguage}
                            disabled={busy} errorLanguages={available.filter(language =>
                                Object.keys(failure?.fields ?? {}).some(target => target.startsWith(`localized.${language}.`)))} />
                    </div>}
                    <div className="space-y-6">{localizedFields.map(field =>
                        fieldBlock(field, localizedKey(tab, field.key), localized[tab]?.[field.key] ?? "", next =>
                            setLocalized(drafts => ({ ...drafts, [tab]: { ...drafts[tab], [field.key]: next } })), disabled || !canEditLanguage))}
                    </div>
                </section>
            )}
            {!singleton && !exists && <p className="text-sm text-muted-foreground">{text("admin.content.editor.hiddennote")}</p>}
            <ContentFeedback notice={notice} failure={failure} reload={() => window.location.reload()} />
            {canWrite && (
                <Button type="submit" size="sm" disabled={disabled}>
                    {busy ? <Loader2 className="animate-spin" /> : <Save />}
                    {text(exists ? "admin.content.editor.save" : "admin.content.editor.create")}
                </Button>
            )}
            {mediaPicker && <MediaPicker open purpose="media" kind={mediaPicker.kind} listOnly canWrite={false}
                onOpenChange={open => { if (!open) setMediaPicker(null); }} onPick={mediaPicker.onPick} />}
        </form>
    );
}
