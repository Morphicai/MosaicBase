"use client";
import { useMemo, useRef, useState } from "react";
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
import type { I18nEntriesPage, I18nEntry, I18nMissingPage, I18nNamespace, I18nExportPayload, I18nImportResult } from "@/lib/core";

type Props = { t: Dictionary["i18nUi"]; enabledLanguages: string[]; namespaces: I18nNamespace[]; entries: I18nEntriesPage | null; missing: I18nMissingPage | null; currentNamespace: string; currentKeyword: string; currentLocale: string; canWrite: boolean };
type Draft = { id?: string; namespace: string; key: string; translations: Record<string, string>; remark: string };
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
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<null | { kind: "saved" | "deleted" } | { kind: "imported"; result: I18nImportResult }>(null);
  const languages = useMemo(() => Array.from(new Set(["zh-CN", ...enabledLanguages, ...(namespaces.find(ns => ns.namespace === currentNamespace)?.locales || []), ...addedLocales, ...Object.keys(draft?.translations || {})])), [enabledLanguages, namespaces, currentNamespace, addedLocales, draft]);

  function navigate(extra: Record<string, string>) {
    const q = new URLSearchParams({ namespace: currentNamespace, keyword, locale: currentLocale, page: "1", ...extra });
    for (const [key, value] of [...q]) if (!value) q.delete(key);
    router.push(`/i18n?${q}`);
  }
  async function request<T>(url: string, method = "GET", body?: unknown): Promise<T> {
    let response: Response;
    try { response = await fetch(url, { method, signal: AbortSignal.timeout(15000), ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }); }
    catch { throw new Error(t.error); }
    const result = await response.json().catch(() => null);
    if (!response.ok || result === null) throw new Error(result?.message || t.error);
    return result;
  }
  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setNotice(null);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : t.error); }
    finally { busy.current = false; setPending(false); }
  }
  function create(namespace: string) {
    setError(""); setNotice(null); setAddedLocales([]); setNewLocale("");
    setDraft({ namespace, key: "", translations: {}, remark: "" });
  }
  function edit(entry: I18nEntry) {
    setError(""); setNewLocale(""); setAddedLocales([]);
    setDraft({ ...entry, translations: { ...entry.translations }, remark: entry.remark || "" });
  }
  async function save() {
    if (!draft || !canWrite) return;
    await run(async () => {
      if (!NS.test(draft.namespace) || !KEY.test(draft.key)) throw new Error(t.invalidInput);
      const translations = Object.fromEntries(Object.entries(draft.translations).filter(([, value]) => value.trim()));
      if (!Object.keys(translations).length) throw new Error(t.requiredSource);
      await request(draft.id ? `/api/i18n/entries/${draft.id}` : "/api/i18n/entries", draft.id ? "PUT" : "POST", draft.id ? { translations, remark: draft.remark } : { namespace: draft.namespace, key: draft.key, translations, remark: draft.remark });
      setDraft(null); setNotice({ kind: "saved" }); navigate({ namespace: draft.namespace, keyword: "" }); router.refresh();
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
  async function importFile() {
    if (!canWrite) return;
    await run(async () => {
      let file: I18nExportPayload;
      try { file = JSON.parse(importText); } catch { throw new Error(t.invalidFile); }
      if (!file || !NS.test(file.namespace) || (currentNamespace && file.namespace !== currentNamespace)) throw new Error(t.invalidFile);
      const result = await request<I18nImportResult>("/api/i18n/import", "POST", { ...file, mode });
      setImportOpen(false); setNotice({ kind: "imported", result });
      navigate({ namespace: file.namespace, keyword: "" }); router.refresh();
    });
  }
  const pages = Math.max(1, Math.ceil((entries?.total || 0) / (entries?.pageSize || 50)));
  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1><p className="mt-2 text-sm text-muted-foreground">{t.description}</p></div>
      <div className="flex flex-wrap gap-2">
        {!canWrite && <Badge variant="secondary">{t.readOnly}</Badge>}
        <Button variant="outline" onClick={exportFile} disabled={!currentNamespace || pending}>{t.export}</Button>
        {canWrite && <><Button variant="outline" disabled={pending} onClick={() => { setImportText(""); setError(""); setImportOpen(true); }}>{t.import}</Button><Button disabled={pending} onClick={() => create(currentNamespace)}>{t.newEntry}</Button></>}
      </div>
    </div>
    {error && !draft && !deleting && !importOpen && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm">{notice.kind === "imported" ? `${t.imported}: ${t.created} ${notice.result.created}, ${t.updated} ${notice.result.updated}, ${t.skipped} ${notice.result.skipped}` : t[notice.kind]}</p>}
    <Card>
      <CardHeader><CardTitle>{t.namespace}</CardTitle><CardDescription>{currentNamespace || t.chooseNamespace}</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={currentNamespace || undefined} onValueChange={namespace => { setKeyword(""); navigate({ namespace, keyword: "", locale: "" }); }}>
            <SelectTrigger className="w-full sm:w-56" aria-label={t.namespace}><SelectValue placeholder={t.namespace} /></SelectTrigger>
            <SelectContent>{namespaces.map(ns => <SelectItem key={ns.namespace} value={ns.namespace}>{ns.namespace} ({ns.keyCount})</SelectItem>)}</SelectContent>
          </Select>
          {canWrite && <Button variant="outline" onClick={() => create("")}>{t.newNamespace}</Button>}
          <form className="flex w-full min-w-0 gap-2 sm:w-auto sm:flex-1" onSubmit={event => { event.preventDefault(); navigate({ keyword }); }}>
            <Input aria-label={t.search} placeholder={t.searchHint} value={keyword} onChange={event => setKeyword(event.target.value)} disabled={!currentNamespace} />
            <Button variant="outline" disabled={!currentNamespace}>{t.search}</Button>
          </form>
          <Select value={currentLocale || "all"} onValueChange={locale => navigate({ locale: locale === "all" ? "" : locale })}>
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
              {canWrite && <TableCell><div className="flex gap-2"><Button variant="ghost" size="sm" onClick={() => edit(entry)}>{t.edit}</Button><Button variant="ghost" size="sm" onClick={() => { setError(""); setDeleting(entry); }}>{t.delete}</Button></div></TableCell>}
            </TableRow>)}</TableBody>
          </Table></div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{entries.total} {t.entries} · {entries.page}/{pages}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={entries.page <= 1} onClick={() => navigate({ page: String(entries.page - 1) })}>{t.previous}</Button><Button variant="outline" size="sm" disabled={entries.page >= pages} onClick={() => navigate({ page: String(entries.page + 1) })}>{t.next}</Button></div></div>
        </>}
      </CardContent>
    </Card>
    <Dialog open={!!draft} onOpenChange={open => { if (!open && !pending) setDraft(null); }}><DialogContent className="max-h-[85vh] overflow-y-auto w-[min(92vw,42rem)]">
      <DialogHeader><DialogTitle>{draft?.id ? t.edit : t.newEntry}</DialogTitle><DialogDescription>{draft?.id ? draft.key : t.newNamespace}</DialogDescription></DialogHeader>
      {draft && <fieldset disabled={pending} className="space-y-4">
        <div className="space-y-2"><Label htmlFor="i18n-ns">{t.namespace}</Label><Input id="i18n-ns" value={draft.namespace} disabled={!!draft.id} onChange={e => setDraft({ ...draft, namespace: e.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="i18n-key">{t.key}</Label><Input id="i18n-key" value={draft.key} disabled={!!draft.id} placeholder="blog.searchButton" onChange={e => setDraft({ ...draft, key: e.target.value })} /></div>
        {languages.map(locale => <div key={locale} className="space-y-2"><Label htmlFor={`i18n-value-${locale}`}>{locale}</Label><Textarea id={`i18n-value-${locale}`} value={draft.translations[locale] || ""} onChange={e => setDraft({ ...draft, translations: { ...draft.translations, [locale]: e.target.value } })} /></div>)}
        <div className="flex items-end gap-2"><div className="flex-1 space-y-2"><Label htmlFor="i18n-add-locale">{t.addLanguage}</Label><Input id="i18n-add-locale" value={newLocale} placeholder={t.languageHint} onChange={e => setNewLocale(e.target.value)} /></div><Button variant="outline" onClick={() => { if (!LOCALE.test(newLocale)) { setError(t.invalidLanguage); return; } setAddedLocales([...addedLocales, newLocale]); setNewLocale(""); setError(""); }}>{t.addLanguage}</Button></div>
        <div className="space-y-2"><Label htmlFor="i18n-remark">{t.remark}</Label><Input id="i18n-remark" maxLength={255} value={draft.remark} onChange={e => setDraft({ ...draft, remark: e.target.value })} /></div>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setDraft(null)}>{t.cancel}</Button><Button disabled={pending} onClick={save}>{t.save}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={!!deleting} onOpenChange={open => { if (!open && !pending) setDeleting(null); }}><DialogContent>
      <DialogHeader><DialogTitle>{t.confirmDelete}</DialogTitle><DialogDescription>{deleting?.key} — {t.deleteHint}</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setDeleting(null)}>{t.cancel}</Button><Button variant="destructive" disabled={pending} onClick={() => run(async () => { if (!deleting || !canWrite) return; await request(`/api/i18n/entries/${deleting.id}`, "DELETE"); setDeleting(null); setNotice({ kind: "deleted" }); router.refresh(); })}>{t.delete}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={importOpen} onOpenChange={open => { if (!pending) setImportOpen(open); }}><DialogContent className="max-h-[85vh] overflow-y-auto w-[min(92vw,42rem)]">
      <DialogHeader><DialogTitle>{t.import}</DialogTitle><DialogDescription>{t.importHint}</DialogDescription></DialogHeader>
      <Label htmlFor="i18n-import-file">{t.file}</Label><Input id="i18n-import-file" type="file" disabled={pending} accept=".json,application/json" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) { setImportText(""); void run(async () => { if (file.size > 1024 * 1024) throw new Error(t.fileTooLarge); try { setImportText(await file.text()); } catch { throw new Error(t.invalidFile); } }); } }} />
      <Label htmlFor="i18n-import-text">JSON</Label><Textarea id="i18n-import-text" rows={8} disabled={pending} value={importText} onChange={e => setImportText(e.target.value)} />
      <Select value={mode} disabled={pending} onValueChange={v => setMode(v as "merge" | "replace")}><SelectTrigger aria-label={t.importMode}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="merge">{t.merge}</SelectItem><SelectItem value="replace">{t.replace}</SelectItem></SelectContent></Select>
      {mode === "replace" && <p className="text-sm text-muted-foreground">{t.replaceHint}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setImportOpen(false)}>{t.close}</Button><Button disabled={pending || !importText.trim()} onClick={importFile}>{t.startImport}</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>;
}
