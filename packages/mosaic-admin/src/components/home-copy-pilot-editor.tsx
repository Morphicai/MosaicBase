"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Save } from "lucide-react";
import { ContentReferenceField } from "@/components/content-reference-field";
import { RichContentReference } from "@/components/editor/rich-content-reference";
import { LanguagePicker } from "@/components/language-picker";
import { MediaPicker } from "@/components/media-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WorkspaceSectionHeading } from "@/components/workspace-presentation";
import { useInterfaceText } from "@/components/providers";
import { extendedHomeCopyFields, heroCopyFields, highlightCopyFields, type HomeCopyRow } from "@/lib/home-copy-pilot";
import { isContentReference, isEditableContentText, sameEditorValue, type EditableContentText } from "@/lib/content-references";
import type { ReferenceTarget } from "@/lib/content-references";

function CopyField({ fieldKey, label, initial, language, languages, canWrite, canReadMedia, referencesEnabled, active, maxLength = 1000 }: {
  fieldKey: string; label: string; initial: EditableContentText; language: string; languages: string[]; canWrite: boolean;
  canReadMedia: boolean; referencesEnabled: boolean; active: boolean; maxLength?: number;
}) {
  const text = useInterfaceText();
  const [value, setValue] = useState(initial);
  const [direct, setDirect] = useState(typeof initial === "string" ? initial : "");
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [message, setMessage] = useState<"saved" | "removed" | "error" | "">("");
  const isEmpty = typeof value === "string" && !value.trim();
  const remove = isEmpty && !!saved;
  const disabled = !canWrite || busy || sameEditorValue(saved, value) || (isEmpty && !saved);
  const id = useId();
  const inputId = active ? fieldKey : id;
  const fieldType = fieldKey === "home.hero.image" ? "image" : fieldKey === "home.hero.ctaHref" ? "link" : fieldKey === "home.intro.html" ? "richText" : "text";
  const target: ReferenceTarget = { path: fieldKey, field: { type: fieldType, maxLength }, locale: language, languages };
  function changeDirect(next: string) { setDirect(next); setValue(next); setMessage(""); }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setMessage("");
    setBusy(true);
    try {
      const response = await fetch(`/api/content/home-copy/${encodeURIComponent(fieldKey)}?language=${encodeURIComponent(language)}`, {
        method: remove ? "DELETE" : "PUT",
        ...(remove ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value }) }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error("Save failed");
      const next = remove ? "" : (await response.json()).value;
      if (!isEditableContentText(next)) throw new Error("Malformed response");
      setValue(next);
      setSaved(next);
      if (typeof next === "string") setDirect(next);
      setMessage(remove ? "removed" : "saved");
    } catch {
      setMessage("error");
    } finally {
      setBusy(false);
    }
  }
  const directControl = <div className="space-y-2">
    {fieldType === "image" && canReadMedia && canWrite && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setMediaOpen(true)}>{text("admin.ui.choosefrommedialibrary")}</Button>}
    <Textarea id={inputId} value={direct} lang={language} dir="auto" readOnly={!canWrite || busy} maxLength={maxLength} rows={fieldType === "richText" ? 6 : 2}
      placeholder={text("admin.homecopy.defaultcopy")} onChange={event => changeDirect(event.target.value)} />
  </div>;
  const reference = isContentReference(value) ? value : undefined;
  const onReferenceChange = (next: typeof reference) => { setValue(next ?? direct); setMessage(""); };
  return <form onSubmit={submit} className="space-y-2">
    <Label htmlFor={fieldType === "richText" && referencesEnabled ? undefined : inputId}>{label}</Label>
    {referencesEnabled ? fieldType === "richText" ?
      <RichContentReference target={target} reference={reference} onReferenceChange={onReferenceChange} value={direct}
        onChange={html => changeDirect(html === "<p></p>" ? "" : html)} disabled={!canWrite || busy} />
      : <ContentReferenceField target={target} reference={reference} onReferenceChange={onReferenceChange} directText={direct}
        multiline={fieldType === "text"} disabled={!canWrite || busy}>{directControl}</ContentReferenceField>
      : directControl}
    {fieldType === "link" && <p className="text-xs text-muted-foreground">{text("admin.homecopy.buttonhint")}</p>}
    {canWrite && <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" size="sm" variant={remove ? "outline" : "default"} disabled={disabled}><Save />{text(remove ? "admin.homecopy.restore" : "admin.homecopy.save")}</Button>
      {message === "error"
        ? <span role="alert" className="text-sm text-destructive">{text("admin.homecopy.savefailed")}</span>
        : <span role="status" className="text-sm text-muted-foreground">{message === "removed" ? text("admin.homecopy.restored") : message === "saved" ? text("admin.homecopy.saved") : ""}</span>}
    </div>}
    {mediaOpen && <MediaPicker open purpose="site-brand" listOnly canWrite={false}
      onOpenChange={setMediaOpen} onPick={item => { changeDirect(item.url); setMediaOpen(false); }} />}
  </form>;
}

function HomeCopyLanguageEditor({ initial, language, languages, canWrite, canReadMedia, extended, active }: {
  initial: HomeCopyRow[]; language: string; languages: string[]; canWrite: boolean; canReadMedia: boolean; extended: boolean; active: boolean;
}) {
  const text = useInterfaceText();
  const values = new Map(initial.map(row => [row.key, row.value]));
  const intro = extended ? extendedHomeCopyFields.find(field => field.key === "home.intro.html" && values.has(field.key)) : undefined;
  const existingHighlights = highlightCopyFields
    .map(group => ({ ...group, fields: group.fields.filter(item => values.has(item.key)) }))
    .filter(group => group.fields.length > 0);
  function field({ key, label, maxLength }: (typeof heroCopyFields)[number] & { maxLength?: number }) {
    return <CopyField key={key} fieldKey={key} label={text(label)} initial={values.get(key) ?? ""} language={language}
      languages={languages} canWrite={canWrite} canReadMedia={canReadMedia} referencesEnabled={extended} active={active} maxLength={maxLength} />;
  }
  return <div className="space-y-5">
    <Card>
      <WorkspaceSectionHeading title={text("admin.homecopy.hero")} />
      <CardContent className="grid gap-5 md:grid-cols-2">
        {heroCopyFields.map(field)}
        {extended && extendedHomeCopyFields.filter(item => item.key !== "home.intro.html").map(field)}
      </CardContent>
    </Card>
    {(intro || existingHighlights.length > 0) && <details className="rounded-lg border bg-card px-5 py-4">
      <summary className="cursor-pointer text-sm font-medium">{text("admin.homecopy.existingsections")}</summary>
      <div className="mt-4 space-y-4">
        <p className="text-sm text-muted-foreground">{text("admin.homecopy.existingsectionshelp")}</p>
        {intro && field(intro)}
        {existingHighlights.map(({ index, fields }) =>
          <details key={index} className="rounded-md border px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium">{text("admin.homecopy.highlight", { index })}</summary>
            <div className="mt-4 space-y-4">{fields.map(field)}</div>
          </details>
        )}
      </div>
    </details>}
  </div>;
}

export function HomeCopyPilotEditor({ initial, language, languages, canWrite, canReadMedia, extended }: {
  initial: HomeCopyRow[]; language: string; languages: string[]; canWrite: boolean; canReadMedia: boolean; extended: boolean;
}) {
  const text = useInterfaceText();
  const [selected, setSelected] = useState(language);
  const [rows, setRows] = useState(() => new Map([[language, initial]]));
  const [error, setError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activeRequest.current?.abort(), []);

  function switchLanguage(next: string) {
    activeRequest.current?.abort();
    setSelected(next);
    setError("");
    const url = new URL(window.location.href);
    url.searchParams.set("language", next);
    window.history.replaceState(null, "", url);
    if (rows.has(next)) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    fetch(`/api/content/home-copy?language=${encodeURIComponent(next)}`, {
      cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    }).then(async response => {
      if (!response.ok) throw new Error();
      const value: unknown = await response.json();
      if (!Array.isArray(value) || !value.every(row => row && typeof row.key === "string" && isEditableContentText(row.value))) throw new Error();
      if (!controller.signal.aborted) setRows(current => new Map(current).set(next, value));
    }).catch(() => { if (!controller.signal.aborted) setError(next); });
  }

  return <div className="space-y-4">
    <LanguagePicker label={text("admin.ui.language2")} tags={languages} value={selected} onChange={switchLanguage} />
    {!canWrite && <p className="text-sm text-muted-foreground">{text("admin.site.readonly")}</p>}
    {error === selected && <div className="flex items-center gap-2" role="alert">
      <p className="text-sm text-destructive">{text("admin.content.reference.loaderror")}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => switchLanguage(selected)}>{text("admin.content.reference.retry")}</Button>
    </div>}
    {!rows.has(selected) && !error && <p role="status" className="text-sm text-muted-foreground">{text("admin.ui.loading")}</p>}
    {[...rows].map(([code, content]) => <div hidden={selected !== code} key={code}>
      <HomeCopyLanguageEditor initial={content} language={code} languages={languages} canWrite={canWrite}
        canReadMedia={canReadMedia} extended={extended} active={selected === code} />
    </div>)}
  </div>;
}
