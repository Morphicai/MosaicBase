"use client";
import { useInterfaceText } from "@/components/providers";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, DialogClose } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { IconPicker } from "@/components/ui/icon-picker";
import { SystemContentValues } from "@/components/system-content-values";
import { ContentReferenceField } from "@/components/content-reference-field";
import { changeMetadataReference } from "@/lib/content-references";
import type { ContentReferenceValue } from "@mosaic-base/site-contract";
import { changeExtensionValue, type SystemContentFields } from "@/lib/content-models-contract";
import { languageName } from "@/components/language-picker";
import type { CategoryInput, CategoryRow, SiteLanguages } from "@/lib/contracts";

type Flat = CategoryRow & { depth: number; articlesLabel?: string };

const EMPTY: CategoryInput = { name: "", code: "", description: "", icon: null, parentId: null, sortWeight: 0, config: { maxCoverImages: 3, maxVersions: 10 } };

function toEdit(c: CategoryRow): CategoryInput {
  return { name: c.name, code: c.code, description: c.description || "", translations: c.translations ?? undefined, icon: c.icon ?? null, parentId: c.parentId ?? null, sortWeight: c.sortWeight ?? 0, config: { maxCoverImages: c.config?.maxCoverImages ?? 3, maxVersions: c.config?.maxVersions ?? 10 }, metadataReferences: c.metadataReferences };
}

function ApiError({ message }: { message: string }) {
  if (!message) return null;
  return <Alert variant="destructive"><AlertDescription>{message}</AlertDescription></Alert>;
}

/* ── 新建 / 编辑分类 Dialog（共用表单） ───────────────────────────── */
export function CategoryFormDialog({ mode, category, flat, canWrite, triggerLabel, extensionSchema, languages }: {
  mode: "create" | "edit";
  category?: CategoryRow;
  flat: Flat[];
  canWrite: boolean;
  triggerLabel?: string;
  extensionSchema?: SystemContentFields;
  languages?: SiteLanguages;
}) {
  const text = useInterfaceText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<CategoryInput>(mode === "edit" && category ? toEdit(category) : EMPTY);
  const [error, setError] = useState("");
  const [language, setLanguage] = useState(languages?.defaultLanguage ?? "");
  const [refreshing, start] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const pending = refreshing || submitting;

  useEffect(() => {
    if (open) {
      setForm(mode === "edit" && category ? toEdit(category) : EMPTY);
      setError("");
    }
  }, [open, mode, category]);

  const parentOptions = flat.filter(f => f.id !== category?.id).map(f => ({ id: f.id, name: "　".repeat(f.depth) + f.name }));

  function set<K extends keyof CategoryInput>(k: K, v: CategoryInput[K]) {
    setForm(f => ({ ...f, [k]: v }));
  }
  function setCfg(k: "maxCoverImages" | "maxVersions", v: number) {
    setForm(f => ({ ...f, config: { ...f.config, [k]: v } }));
  }
  function setReference(path: string, value?: ContentReferenceValue) {
    setForm(current => ({ ...current, metadataReferences: changeMetadataReference(current.metadataReferences, path, value) }));
  }
  function setTranslation(field: "name" | "description", value: string) {
    setForm(current => ({ ...current, translations: {
      ...current.translations, [language]: { ...current.translations?.[language], [field]: value },
    } }));
  }

  async function submit() {
    if (pending) return;
    setSubmitting(true); setError("");
    try {
      const url = mode === "create" ? "/api/categories" : `/api/categories/${category!.id}`;
      const method = mode === "create" ? "POST" : "PUT";
      const res = await fetch(url, {
        method,
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json", Origin: window.location.origin },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.message || data.error || text("admin.ui.couldnotsave")); return; }
      setOpen(false);
      start(() => router.refresh());
    } catch { setError(text("admin.ui.couldnotsave")); }
    finally { setSubmitting(false); }
  }

  if (!canWrite) return null;
  return (
    <Dialog open={open} onOpenChange={value => !pending && setOpen(value)}>
      <DialogTrigger asChild>
        {mode === "create"
          ? <Button size="sm"><Plus className="size-4" />{triggerLabel || text("admin.ui.newcategory")}</Button>
          : <Button size="icon" variant="ghost" aria-label={text("admin.ui.edit2", {value: category!.name})}><Pencil className="size-4" /></Button>}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === "create" ? text("admin.ui.newcategory") : text("admin.ui.editcategory")}</DialogTitle>
          <DialogDescription>
            {mode === "create" ? text("admin.ui.thenewcategorywillbeavailablein") : text("admin.category.edithint")}
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={pending} className="min-w-0 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cat-name">{text("admin.ui.name")}</Label>
            <ContentReferenceField target={{ path: "name", field: { type: "text", required: true, maxLength: 100 }, locale: languages?.defaultLanguage, languages: languages?.enabledLanguages }}
              reference={form.metadataReferences?.name} onReferenceChange={next => setReference("name", next)} directText={form.name} disabled={pending}>
              <Input id="cat-name" value={form.name} maxLength={100} onChange={e => set("name", e.target.value)} placeholder={text("admin.ui.forexampletechnicalnotes")} />
            </ContentReferenceField>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-code">{text("admin.ui.identifier")}</Label>
            <Input id="cat-code" value={form.code} maxLength={100} onChange={e => set("code", e.target.value.toLowerCase())} placeholder={text("admin.ui.forexampletechnoteslowercaselettersnumbers")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-desc">{text("admin.ui.descriptionoptional")}</Label>
            <ContentReferenceField target={{ path: "description", field: { type: "text", maxLength: 500 }, locale: languages?.defaultLanguage, languages: languages?.enabledLanguages }}
              reference={form.metadataReferences?.description} onReferenceChange={next => setReference("description", next)} directText={form.description || ""} disabled={pending}>
              <Input id="cat-desc" value={form.description || ""} maxLength={500} onChange={e => set("description", e.target.value)} placeholder={text("admin.ui.describewhatbelongsinthiscategory")} />
            </ContentReferenceField>
          </div>
          {languages && language && <div className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="cat-language">{text("admin.category.translations")}</Label>
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger id="cat-language" className="max-w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {languages.enabledLanguages.map(tag => <SelectItem key={tag} value={tag}>{languageName(tag, tag)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-local-name">{text("admin.category.translatedname")}</Label>
              <Input id="cat-local-name" value={form.translations?.[language]?.name ?? ""} maxLength={100} onChange={event => setTranslation("name", event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-local-description">{text("admin.category.translateddescription")}</Label>
              <Input id="cat-local-description" value={form.translations?.[language]?.description ?? ""} maxLength={500} onChange={event => setTranslation("description", event.target.value)} />
            </div>
          </div>}
          <IconPicker label={text("admin.category.iconlabel")} name={form.name} value={form.icon} onChange={icon => set("icon", icon)} disabled={pending} />
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>{text("admin.ui.parentcategory")}</Label>
              <Select value={form.parentId ? String(form.parentId) : "none"} onValueChange={v => set("parentId", v === "none" ? null : Number(v))}>
                <SelectTrigger aria-label={text("admin.ui.parentcategory")}><SelectValue placeholder={text("admin.ui.toplevelnoparent")} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{text("admin.ui.toplevelnoparent")}</SelectItem>
                  {parentOptions.map(o => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-weight">{text("admin.ui.sortweight")}</Label>
              <Input id="cat-weight" type="number" min={0} max={999} value={form.sortWeight ?? 0} onChange={e => set("sortWeight", Number(e.target.value) || 0)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="cat-cover">{text("admin.ui.coverlimit")}</Label>
              <Input id="cat-cover" type="number" min={1} max={10} value={form.config?.maxCoverImages ?? 3} onChange={e => setCfg("maxCoverImages", Number(e.target.value) || 3)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-versions">{text("admin.ui.versionlimit")}</Label>
              <Input id="cat-versions" type="number" min={1} max={50} value={form.config?.maxVersions ?? 10} onChange={e => setCfg("maxVersions", Number(e.target.value) || 10)} />
            </div>
          </div>
          <ApiError message={error} />
          {extensionSchema && <SystemContentValues fields={extensionSchema.fields}
            values={{ ...category?.extensions, ...form.extensions }} disabled={pending}
            language={languages?.defaultLanguage} languages={languages?.enabledLanguages}
            onChange={(key, value) => setForm(current => ({ ...current, ...changeExtensionValue(extensionSchema, current, key, value) }))} />}
        </fieldset>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" disabled={pending}>{text("admin.ui.cancel")}</Button></DialogClose>
          <Button onClick={submit} disabled={pending || (!form.name.trim() && !form.metadataReferences?.name) || !form.code.trim()}>{pending ? text("admin.ui.saving") : mode === "create" ? text("admin.ui.create") : text("admin.ui.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── 删除确认（含二次输入 code） ───────────────────────────────────── */
export function DeleteCategoryDialog({ category, canWrite }: { category: CategoryRow; canWrite: boolean }) {
  const text = useInterfaceText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmCode, setConfirmCode] = useState("");
  const [error, setError] = useState("");
  const [refreshing, start] = useTransition();
  const [submitting, setSubmitting] = useState(false);
  const pending = refreshing || submitting;

  async function remove() {
    if (pending) return;
    setSubmitting(true); setError("");
    try {
      const res = await fetch(`/api/categories/${category.id}`, { method: "DELETE", signal: AbortSignal.timeout(15000), headers: { Origin: window.location.origin } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.message || data.error || text("admin.ui.couldnotdelete")); return; }
      setOpen(false);
      start(() => router.refresh());
    } catch { setError(text("admin.ui.couldnotdelete")); }
    finally { setSubmitting(false); }
  }

  if (!canWrite) return null;
  return (
    <Dialog open={open} onOpenChange={v => { if (pending) return; setOpen(v); if (!v) { setConfirmCode(""); setError(""); } }}>
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" aria-label={text("admin.ui.delete", {value: category.name})}><Trash2 className="size-4" /></Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{text("admin.ui.deletecategory")}</DialogTitle>
          <DialogDescription>{text("admin.category.delete", { name: category.name, code: category.code })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{text("admin.category.confirm", { code: category.code })}</p>
          <Input value={confirmCode} onChange={e => setConfirmCode(e.target.value)} placeholder={category.code} aria-label={text("admin.ui.confirmidentifier")} />
          <ApiError message={error} />
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" disabled={pending}>{text("admin.ui.cancel")}</Button></DialogClose>
          <Button variant="destructive" onClick={remove} disabled={pending || confirmCode.trim() !== category.code}>{pending ? text("admin.ui.deleting") : text("admin.ui.delete3")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
