"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import type { Dictionary } from "@/lib/dictionary";
import type { I18nEntriesPage, I18nEntry, I18nMissingPage, I18nNamespace, I18nExportPayload, I18nImportResult, I18nImportPreview, I18nImportInput } from "@/lib/core";

type Props = { t: Dictionary["i18nUi"]; enabledLanguages: string[]; namespaces: I18nNamespace[]; entries: I18nEntriesPage | null; missing: I18nMissingPage | null; currentNamespace: string; currentKeyword: string; currentLocale: string; canWrite: boolean };
type Draft = { id?: string; rowRevision?: number; namespace: string; key: string; translations: Record<string, string>; remark: string };
class ActionError extends Error { constructor(message: string, public status = 0, public code = "") { super(message); } }
const NS = /^[a-z][a-z0-9-]{0,63}$/;
const KEY = /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/;
const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;

export function I18nManager({ t, enabledLanguages, namespaces, entries, missing, currentNamespace, currentKeyword, currentLocale, canWrite }: Props) {
  const router = useRouter();
  const [keyword, setKeyword] = useState(currentKeyword);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [addedLocales, setAddedLocales] = useState<string[]>([]);
  const [newLocale, setNewLocale] = useState("");
  const [deleting, setDeleting] = useState<I18nEntry | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [importPreview, setImportPreview] = useState<I18nImportPreview | null>(null);
  const [diffPage, setDiffPage] = useState(1);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<I18nEntry | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const generation = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<null | { kind: "saved" | "deleted"; namespace: string } | { kind: "imported"; result: I18nImportResult; namespace: string }>(null);
  const languages = useMemo(() => Array.from(new Set(["zh-CN", ...enabledLanguages, ...(namespaces.find(ns => ns.namespace === currentNamespace)?.locales || []), ...addedLocales, ...Object.keys(draft?.translations || {})])), [enabledLanguages, namespaces, currentNamespace, addedLocales, draft]);

  useEffect(() => {
    generation.current++; activeRequest.current?.abort(); activeRequest.current = null; busy.current = false;
    setPending(false); setDraft(null); setDeleting(null); setImportOpen(false); setImportPreview(null); setLatest(null); setConflict(false); setError(""); setNotice(value => value?.namespace === currentNamespace ? value : null);
    return () => { generation.current++; activeRequest.current?.abort(); };
  }, [currentNamespace]);
  useEffect(() => { setKeyword(currentKeyword); }, [currentKeyword]);

  function navigate(extra: Record<string, string>) {
    if (extra.keyword !== undefined) setKeyword(extra.keyword);
    const q = new URLSearchParams({ namespace: currentNamespace, keyword, locale: currentLocale, page: "1", ...extra });
    for (const [key, value] of [...q]) if (!value) q.delete(key);
    router.push(`/i18n?${q}`);
  }
  async function request<T>(url: string, method = "GET", body?: unknown): Promise<T> {
    const current = generation.current, controller = activeRequest.current ?? new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, { method, signal: controller.signal, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      const result = await response.json().catch(() => null);
      if (current !== generation.current) throw new ActionError("stale", -1);
      if (!response.ok || result === null) {
        const code = typeof result?.failureCode === "string" ? result.failureCode : "";
        throw new ActionError(response.status === 409 ? t.conflict : response.status === 404 ? t.entryRemoved : code === "I18N_IMPORT_TOO_LARGE" ? t.fileTooLarge : code === "I18N_IMPORT_PREVIEW_TOO_LARGE" ? t.previewTooLarge : response.status === 400 && url.includes("/import") ? t.invalidFile : response.status === 400 && code.startsWith("I18N_") ? t.invalidInput : t.error, response.status, code);
      }
      return result;
    } catch (error) {
      if (error instanceof ActionError) throw error;
      throw new ActionError(t.error);
    } finally { clearTimeout(timer); }
  }
  async function run(action: (isCurrent: () => boolean) => Promise<void>) {
    if (busy.current) return;
    const current = ++generation.current;
    busy.current = true; activeRequest.current = new AbortController(); setPending(true); setError(""); setNotice(null);
    try { await action(() => current === generation.current); }
    catch (error) {
      if (current === generation.current) {
        if (importOpen && error instanceof ActionError && [400, 403].includes(error.status)) setImportPreview(null);
        if (error instanceof ActionError && (error.status === 409 || error.code.startsWith("CONFIGURATION_CONFIRMATION_") || error.code === "I18N_IMPORT_PREVIEW_CONFLICT")) {
          setConflict(true); setImportPreview(null); setError(importOpen ? t.previewStale : t.conflict);
        } else setError(error instanceof Error ? error.message : t.error);
      }
    } finally { if (current === generation.current) { busy.current = false; activeRequest.current = null; setPending(false); } }
  }
  function returnFocus(event: Event) { event.preventDefault(); const target = opener.current; if (target?.isConnected && !target.disabled) target.focus(); else document.getElementById("i18n-namespace-filter")?.focus(); }
  function resetReview() { setConflict(false); setLatest(null); }
  async function reviewLatest(id: string) { await run(async () => { setLatest(await request<I18nEntry>(`/api/i18n/entries/${id}`)); }); }
  function adoptLatest() {
    if (!latest) return;
    if (draft) setDraft({ ...latest, translations: { ...latest.translations }, remark: latest.remark || "" });
    else if (deleting) setDeleting(latest);
    resetReview(); setError(""); setAddedLocales([]); setNewLocale("");
  }
  function reviewPanel(id?: string) {
    if (!conflict || !id) return null;
    const local = draft?.translations ?? deleting?.translations ?? {};
    return <div className="min-w-0 space-y-3 rounded-md border p-3">
      <p className="text-sm text-muted-foreground">{t.inputRetained}</p>
      <Button variant="outline" disabled={pending} onClick={() => reviewLatest(id)}>{t.reviewLatest}</Button>
      {latest && <>
        <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>{t.locale}</TableHead><TableHead>{t.yourValue}</TableHead><TableHead>{t.serverValue}</TableHead></TableRow></TableHeader><TableBody>
          {[...new Set([...Object.keys(local), ...Object.keys(latest.translations)])].sort().map(locale => <TableRow key={locale}><TableCell>{locale}</TableCell><TableCell className="max-w-56 break-words whitespace-pre-wrap">{local[locale] || "—"}</TableCell><TableCell className="max-w-56 break-words whitespace-pre-wrap">{latest.translations[locale] || "—"}</TableCell></TableRow>)}
          <TableRow><TableCell>{t.remark}</TableCell><TableCell className="break-words">{draft?.remark ?? deleting?.remark ?? "—"}</TableCell><TableCell className="break-words">{latest.remark || "—"}</TableCell></TableRow>
        </TableBody></Table></div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={pending} onClick={() => { setLatest(null); setError(t.conflict); }}>{t.keepInput}</Button><Button disabled={pending} onClick={adoptLatest}>{t.useServer}</Button></div>
      </>}
    </div>;
  }
  function create(namespace: string) {
    resetReview(); setError(""); setNotice(null); setAddedLocales([]); setNewLocale("");
    setDraft({ namespace, key: "", translations: {}, remark: "" });
  }
  function edit(entry: I18nEntry) {
    resetReview(); setError(""); setNewLocale(""); setAddedLocales([]);
    setDraft({ ...entry, translations: { ...entry.translations }, remark: entry.remark || "" });
  }
  async function save() {
    if (!draft || !canWrite) return;
    await run(async () => {
      if (!NS.test(draft.namespace) || !KEY.test(draft.key)) throw new Error(t.invalidInput);
      const translations = Object.fromEntries(Object.entries(draft.translations).filter(([, value]) => value.trim()));
      if (!Object.keys(translations).length) throw new Error(t.requiredSource);
      await request(draft.id ? `/api/i18n/entries/${draft.id}` : "/api/i18n/entries", draft.id ? "PUT" : "POST", draft.id ? { expectedRevision: draft.rowRevision, translations, remark: draft.remark } : { namespace: draft.namespace, key: draft.key, translations, remark: draft.remark });
      setDraft(null); setNotice({ kind: "saved", namespace: draft.namespace }); navigate({ namespace: draft.namespace, keyword: "" }); router.refresh();
    });
  }
  async function exportFile() {
    await run(async () => {
      const data = await request<I18nExportPayload>(`/api/i18n/export?namespace=${encodeURIComponent(currentNamespace)}`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = `${currentNamespace}.json`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  function importInput(): I18nImportInput {
    let file: I18nExportPayload;
    try { file = JSON.parse(importText); } catch { throw new Error(t.invalidFile); }
    if (new TextEncoder().encode(importText).byteLength > 1024 * 1024) throw new Error(t.fileTooLarge);
    if (!file || typeof file.namespace !== "string" || !NS.test(file.namespace) || (currentNamespace && file.namespace !== currentNamespace)) throw new Error(t.invalidFile);
    return { namespace: file.namespace, entries: file.entries, mode };
  }
  async function previewImport() {
    if (!canWrite) return;
    await run(async () => { const input = importInput(); setImportPreview(await request<I18nImportPreview>("/api/i18n/import/preview", "POST", input)); setDiffPage(1); resetReview(); });
  }
  async function importFile() {
    if (!canWrite || !importPreview) return;
    await run(async () => {
      const file = importInput();
      const result = await request<I18nImportResult>("/api/i18n/import", "POST", { ...file, expectedNamespaceRevision: importPreview.expectedNamespaceRevision, previewDigest: importPreview.previewDigest, previewToken: importPreview.previewToken });
      setImportOpen(false); setImportPreview(null); setNotice({ kind: "imported", result, namespace: file.namespace });
      navigate({ namespace: file.namespace, keyword: "" }); router.refresh();
    });
  }
  const diffRows = useMemo(() => importPreview?.changes.flatMap(change => [
    ...change.locales.map(value => ({ key: change.key, field: value.locale, before: value.before, after: value.after, removed: value.kind === "removed" })),
    ...(change.remark ? [{ key: change.key, field: t.remark, ...change.remark, removed: change.remark.after === null }] : []),
    ...(!change.locales.length && !change.remark ? [{ key: change.key, field: "—", before: null, after: t.created, removed: false }] : []),
  ]) ?? [], [importPreview, t.remark, t.created]);
  const diffPages = Math.max(1, Math.ceil(diffRows.length / 50));
  const pages = Math.max(1, Math.ceil((entries?.total || 0) / (entries?.pageSize || 50)));
  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1><p className="mt-2 text-sm text-muted-foreground">{t.description}</p></div>
      <div className="flex flex-wrap gap-2">
        {!canWrite && <Badge variant="secondary">{t.readOnly}</Badge>}
        <Button variant="outline" onClick={exportFile} disabled={!currentNamespace || pending}>{t.export}</Button>
        {canWrite && <><Button variant="outline" disabled={pending} onClick={event => { opener.current = event.currentTarget; setImportText(""); setImportPreview(null); resetReview(); setError(""); setImportOpen(true); }}>{t.import}</Button><Button disabled={pending} onClick={event => { opener.current = event.currentTarget; create(currentNamespace); }}>{t.newEntry}</Button></>}
      </div>
    </div>
    {error && !draft && !deleting && !importOpen && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice.kind === "imported" ? `${t.imported}: ${t.created} ${notice.result.created}, ${t.updated} ${notice.result.updated}, ${t.skipped} ${notice.result.skipped}` : t[notice.kind]}</p>}
    <Card>
      <CardHeader><CardTitle>{t.namespace}</CardTitle><CardDescription>{currentNamespace || t.chooseNamespace}</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select disabled={pending} value={currentNamespace || undefined} onValueChange={namespace => { setKeyword(""); navigate({ namespace, keyword: "", locale: "" }); }}>
            <SelectTrigger id="i18n-namespace-filter" className="w-full sm:w-56" aria-label={t.namespace}><SelectValue placeholder={t.namespace} /></SelectTrigger>
            <SelectContent>{namespaces.map(ns => <SelectItem key={ns.namespace} value={ns.namespace}>{ns.namespace} ({ns.keyCount})</SelectItem>)}</SelectContent>
          </Select>
          {canWrite && <Button variant="outline" disabled={pending} onClick={event => { opener.current = event.currentTarget; create(""); }}>{t.newNamespace}</Button>}
          <form className="flex w-full min-w-0 gap-2 sm:w-auto sm:flex-1" onSubmit={event => { event.preventDefault(); navigate({ keyword }); }}>
            <Input aria-label={t.search} placeholder={t.searchHint} value={keyword} onChange={event => setKeyword(event.target.value)} disabled={!currentNamespace || pending} />
            <Button variant="outline" disabled={!currentNamespace || pending}>{t.search}</Button>
          </form>
          <Select disabled={pending} value={currentLocale || "all"} onValueChange={locale => navigate({ locale: locale === "all" ? "" : locale })}>
            <SelectTrigger className="w-full sm:w-44" aria-label={t.locale}><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">{t.allLanguages}</SelectItem>{languages.map(locale => <SelectItem key={locale} value={locale}>{locale}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {missing && missing.total > 0 && <p className="text-sm text-muted-foreground">{currentLocale}: {missing.total} {t.missing}</p>}
        {!entries?.items.length ? <p className="py-8 text-center text-sm text-muted-foreground">{currentNamespace ? t.empty : t.chooseNamespace}</p> : <>
          <div className="overflow-x-auto rounded-md border"><Table>
            <TableHeader><TableRow><TableHead>{t.key}</TableHead>{languages.map(locale => <TableHead key={locale}>{locale}</TableHead>)}<TableHead>{t.remark}</TableHead>{canWrite && <TableHead />}</TableRow></TableHeader>
            <TableBody>{entries.items.map(entry => <TableRow key={entry.id} data-testid={`i18n-row-${entry.key}`}>
              <TableCell className="font-mono text-xs whitespace-nowrap">{entry.key}</TableCell>
              {languages.map(locale => <TableCell key={locale} className="max-w-64"><span className="line-clamp-2" title={entry.translations[locale]}>{entry.translations[locale]?.trim() || <Badge variant="outline">{t.missing}</Badge>}</span></TableCell>)}
              <TableCell className="max-w-48"><span className="line-clamp-2">{entry.remark || "—"}</span></TableCell>
              {canWrite && <TableCell><div className="flex gap-2"><Button variant="ghost" size="sm" disabled={pending} onClick={event => { opener.current = event.currentTarget; edit(entry); }}>{t.edit}</Button><Button variant="ghost" size="sm" disabled={pending} onClick={event => { opener.current = event.currentTarget; resetReview(); setError(""); setDeleting(entry); }}>{t.delete}</Button></div></TableCell>}
            </TableRow>)}</TableBody>
          </Table></div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{entries.total} {t.entries} · {entries.page}/{pages}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={entries.page <= 1} onClick={() => navigate({ page: String(entries.page - 1) })}>{t.previous}</Button><Button variant="outline" size="sm" disabled={entries.page >= pages} onClick={() => navigate({ page: String(entries.page + 1) })}>{t.next}</Button></div></div>
        </>}
      </CardContent>
    </Card>
    <Dialog open={!!draft} onOpenChange={open => { if (!open && !pending) setDraft(null); }}><DialogContent onCloseAutoFocus={returnFocus} closeDisabled={pending} className="max-h-[85vh] overflow-y-auto w-[min(92vw,42rem)]">
      <DialogHeader><DialogTitle>{latest ? t.compareTitle : draft?.id ? t.edit : t.newEntry}</DialogTitle><DialogDescription>{draft?.id ? draft.key : t.newNamespace}</DialogDescription></DialogHeader>
      {draft && !latest && <fieldset disabled={pending || !canWrite} className="space-y-4">
        <div className="space-y-2"><Label htmlFor="i18n-ns">{t.namespace}</Label><Input id="i18n-ns" value={draft.namespace} disabled={!!draft.id} onChange={e => setDraft({ ...draft, namespace: e.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="i18n-key">{t.key}</Label><Input id="i18n-key" value={draft.key} disabled={!!draft.id} placeholder="blog.searchButton" onChange={e => setDraft({ ...draft, key: e.target.value })} /></div>
        {languages.map(locale => <div key={locale} className="space-y-2"><Label htmlFor={`i18n-value-${locale}`}>{locale}</Label><Textarea id={`i18n-value-${locale}`} value={draft.translations[locale] || ""} onChange={e => setDraft({ ...draft, translations: { ...draft.translations, [locale]: e.target.value } })} /></div>)}
        <div className="flex items-end gap-2"><div className="flex-1 space-y-2"><Label htmlFor="i18n-add-locale">{t.addLanguage}</Label><Input id="i18n-add-locale" value={newLocale} placeholder={t.languageHint} onChange={e => setNewLocale(e.target.value)} /></div><Button variant="outline" onClick={() => { if (!LOCALE.test(newLocale)) { setError(t.invalidLanguage); return; } setAddedLocales([...addedLocales, newLocale]); setNewLocale(""); setError(""); }}>{t.addLanguage}</Button></div>
        <div className="space-y-2"><Label htmlFor="i18n-remark">{t.remark}</Label><Input id="i18n-remark" maxLength={255} value={draft.remark} onChange={e => setDraft({ ...draft, remark: e.target.value })} /></div>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {reviewPanel(draft?.id)}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setDraft(null)}>{t.cancel}</Button><Button disabled={pending || conflict || !canWrite} onClick={save}>{t.save}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={!!deleting} onOpenChange={open => { if (!open && !pending) setDeleting(null); }}><DialogContent onCloseAutoFocus={returnFocus} closeDisabled={pending} className="max-h-[85vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{t.confirmDelete}</DialogTitle><DialogDescription>{deleting?.key} — {t.deleteHint}</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {reviewPanel(deleting?.id)}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setDeleting(null)}>{t.cancel}</Button><Button variant="destructive" disabled={pending || conflict || !canWrite} onClick={() => run(async () => { if (!deleting || !canWrite) return; await request(`/api/i18n/entries/${deleting.id}`, "DELETE", { expectedRevision: deleting.rowRevision }); setDeleting(null); setNotice({ kind: "deleted", namespace: currentNamespace }); router.refresh(); })}>{t.delete}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={importOpen} onOpenChange={open => { if (!pending) setImportOpen(open); }}><DialogContent onCloseAutoFocus={returnFocus} closeDisabled={pending} className="max-h-[85vh] overflow-y-auto w-[min(92vw,56rem)]">
      <DialogHeader><DialogTitle>{t.import}</DialogTitle><DialogDescription>{t.importHint}</DialogDescription></DialogHeader>
      <Label htmlFor="i18n-import-file">{t.file}</Label><Input id="i18n-import-file" type="file" disabled={pending || !canWrite} accept=".json,application/json" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) { setImportPreview(null); void run(async isCurrent => { if (file.size > 1024 * 1024) throw new Error(t.fileTooLarge); try { const text = await file.text(); if (isCurrent()) setImportText(text); } catch { throw new Error(t.invalidFile); } }); } }} />
      <Label htmlFor="i18n-import-text">JSON</Label><Textarea id="i18n-import-text" className="h-40 field-sizing-fixed font-mono text-xs" disabled={pending || !canWrite} value={importText} onChange={e => { setImportText(e.target.value); setImportPreview(null); }} />
      <Select value={mode} disabled={pending || !canWrite} onValueChange={value => { setMode(value as "merge" | "replace"); setImportPreview(null); }}><SelectTrigger aria-label={t.importMode}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="merge">{t.merge}</SelectItem><SelectItem value="replace">{t.replace}</SelectItem></SelectContent></Select>
      {mode === "replace" && <p className="text-sm text-muted-foreground">{t.replaceHint}</p>}
      {importPreview && <section className="min-w-0 space-y-3 rounded-md border p-3" aria-label={t.previewImport}>
        <p className="text-sm">{t.created}: {importPreview.created} · {t.updated}: {importPreview.updated} · {t.skipped}: {importPreview.skipped}</p>
        {diffRows.some(row => row.removed) && <p role="status" className="text-sm text-destructive">{t.removalWarning}</p>}
        {!diffRows.length ? <p className="text-sm text-muted-foreground">{t.noChanges}</p> : <>
          <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>{t.key}</TableHead><TableHead>{t.locale}</TableHead><TableHead>{t.beforeImport}</TableHead><TableHead>{t.afterImport}</TableHead></TableRow></TableHeader><TableBody>{diffRows.slice((diffPage - 1) * 50, diffPage * 50).map((row, index) => <TableRow key={index}><TableCell className="font-mono text-xs">{row.key}</TableCell><TableCell>{row.field}</TableCell><TableCell className="max-w-64 whitespace-pre-wrap break-words">{row.before === null ? "—" : row.before || t.emptyValue}</TableCell><TableCell className="max-w-64 whitespace-pre-wrap break-words">{row.after === null ? <Badge variant="destructive">{t.removed}</Badge> : row.after || t.emptyValue}</TableCell></TableRow>)}</TableBody></Table></div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{t.page} {diffPage}/{diffPages} · {diffRows.length}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={pending || diffPage <= 1} onClick={() => setDiffPage(page => page - 1)}>{t.previous}</Button><Button variant="outline" size="sm" disabled={pending || diffPage >= diffPages} onClick={() => setDiffPage(page => page + 1)}>{t.next}</Button></div></div>
        </>}
      </section>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setImportOpen(false)}>{t.close}</Button>{importPreview ? <Button disabled={pending || !canWrite} onClick={importFile}>{t.confirmImport}</Button> : <Button disabled={pending || !canWrite || !importText.trim()} onClick={previewImport}>{t.previewImport}</Button>}</DialogFooter>
    </DialogContent></Dialog>
  </div>;
}
