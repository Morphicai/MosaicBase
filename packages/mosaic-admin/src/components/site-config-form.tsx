"use client";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ImagePlus, Save } from "lucide-react";
import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { MediaPicker } from "@/components/media-picker";
import { LanguagePicker } from "@/components/language-picker";
import { ContentReferenceField } from "@/components/content-reference-field";
import { SystemContentValues } from "@/components/system-content-values";
import { changeExtensionValue, type ExtensionInput, type SystemContentFields } from "@/lib/content-models-contract";
import { parseManagedSite, parseSiteDraftConfig, parseSiteImpact, siteEditBaseline } from "@/lib/site-management-contract";
import type { LocalizedCopy, MediaPick, SiteConfig, ManagedSiteConfig, SiteEditBaseline, SiteLanguageImpactPreview } from "@/lib/contracts";
import type { InterfaceKey } from "@/lib/interface-text";
import { changeMetadataReference } from "@/lib/content-references";
import type { ContentReferenceField as ReferenceSchema, ContentReferenceValue } from "@mosaic-base/site-contract";

type Props = { initial: ManagedSiteConfig; canWrite: boolean; canReadMedia: boolean; canUploadMedia: boolean; homePanel?: ReactNode; startOnHome?: boolean; showNavigation?: boolean; extensionSchema?: SystemContentFields };
type Section = "brand" | "home" | "seo" | "languages" | "extensions";
const emptyCopy = (): LocalizedCopy => ({ name: "", description: "", seo: { title: "", description: "" } });

export function SiteConfigForm({ initial, canWrite, canReadMedia, canUploadMedia, homePanel, startOnHome, showNavigation, extensionSchema }: Props) {
  const text = useInterfaceText();
  const zh = useInterfaceLocale() === "zh-CN";
  const router = useRouter();
  const [config, setConfig] = useState<SiteConfig>(() => structuredClone(initial.config));
  const [extensions, setExtensions] = useState(initial.extensions);
  const [references, setReferences] = useState(initial.metadataReferences);
  const [extensionChanges, setExtensionChanges] = useState<ExtensionInput>({});
  const [baseline, setBaseline] = useState(() => siteEditBaseline(initial));
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<ManagedSiteConfig | null>(null);
  const [review, setReview] = useState<{ input: SiteConfig; preview: SiteLanguageImpactPreview } | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const compareButton = useRef<HTMLButtonElement>(null);
  const [activeSection, setActiveSection] = useState<Section>(startOnHome && homePanel ? "home" : "brand");
  const onHome = activeSection === "home";
  const [error, setError] = useState<InterfaceKey | "">("");
  const [notice, setNotice] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [refreshing, start] = useTransition();
  const pending = saving || refreshing;
  const [dirty, setDirty] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<"logo" | "seo" | null>(null);
  const languages = config.enabledLanguages;
  const languageName = (code: string) => code === "zh-CN" ? text("admin.site.chinese") : code === "en-US" ? text("admin.site.english") : code;
  const knownLanguages = Array.from(new Set(["en-US", "zh-CN", ...initial.config.enabledLanguages, ...config.enabledLanguages, ...Object.keys(config.copy)]));
  const baselineLabel = (value: SiteEditBaseline) => "expectedRevision" in value
    ? text("admin.site.editrevision", { value: value.expectedRevision })
    : text("admin.site.editrevisions", { presentation: value.expectedPresentationRevision, policy: value.expectedPolicyRevision });

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function update(mutate: (value: SiteConfig) => SiteConfig) {
    if (!canWrite || pending) return;
    setConfig(mutate); setDirty(true); setNotice(false); setReview(null);
  }
  function setCopy(code: string, mutate: (value: LocalizedCopy) => LocalizedCopy) {
    update(value => ({ ...value, copy: { ...value.copy, [code]: mutate(value.copy[code] ?? emptyCopy()) } }));
  }
  function setReference(path: string, next: ContentReferenceValue | undefined) {
    setReferences(current => changeMetadataReference(current, path, next));
    setDirty(true); setNotice(false); setReview(null);
  }
  function referenceField(path: string, field: ReferenceSchema, children: ReactNode, language = config.defaultLanguage, direct?: string, multiline = false) {
    return <ContentReferenceField target={{ path, field, locale: language, languages }} reference={references?.[path]}
      onReferenceChange={next => setReference(path, next)} disabled={!canWrite || pending} directText={direct} multiline={multiline}>
      {children}
    </ContentReferenceField>;
  }
  function toggleLanguage(code: string) {
    update(value => {
      const enabledLanguages = value.enabledLanguages.includes(code) ? value.enabledLanguages.filter(item => item !== code) : [...value.enabledLanguages, code];
      if (!enabledLanguages.length) return value;
      // Keep unsaved copy locally so toggling a language back on restores the user's edits.
      // The submitted candidate contains only enabled languages.
      return { ...value, enabledLanguages, defaultLanguage: enabledLanguages.includes(value.defaultLanguage) ? value.defaultLanguage : enabledLanguages[0] };
    });
  }
  function addLanguage(code: string) {
    update(value => value.enabledLanguages.includes(code) ? value : { ...value, enabledLanguages: [...value.enabledLanguages, code] });
  }
  function onPick(pick: MediaPick) {
    if (pickerTarget === "logo") update(value => ({ ...value, logoUrl: pick.url }));
    else if (pickerTarget === "seo") update(value => ({ ...value, seo: { imageUrl: pick.url } }));
    setPickerTarget(null);
  }

  async function request(path: string, method = "GET", body?: unknown) {
    const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000), cache: "no-store" });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw { status: response.status, code: failure.failureCode || failure.message };
    }
    return response.json();
  }
  async function run(work: () => Promise<void>) {
    if (!canWrite || savingRef.current || pending) return;
    setError(""); setNotice(false);
    savingRef.current = true; setSaving(true);
    try { await work(); }
    catch (error) {
      setReview(null);
      const failure = error as {status?: number; code?: string};
      if (failure.status === 409) { setConflict(true); setError("admin.site.conflict"); }
      else if (failure.code === "CONFIGURATION_CONFIRMATION_EXPIRED") setError("admin.site.confirmationexpired");
      else setError(failure.status === 400 ? "admin.site.invalidmedia" : "admin.site.savefailed");
    }
    finally { savingRef.current = false; setSaving(false); }
  }
  async function submit(input: SiteConfig, confirmation?: string) {
    const saved = parseManagedSite(await request("/api/site", "PUT", { config: input, ...baseline, ...extensionChanges, ...referenceInput(), ...(confirmation ? { confirmation } : {}) }));
    setExtensions(saved.extensions); setExtensionChanges({});
    setReferences(saved.metadataReferences);
    setConfig(saved.config); setBaseline(siteEditBaseline(saved)); setReview(null); setConflict(false); setDirty(false); setNotice(true); start(() => router.refresh());
  }
  function referenceInput() {
    if (!references) return {};
    return { metadataReferences: Object.fromEntries(Object.entries(references).filter(([path]) =>
      !path.startsWith("copy.") || languages.some(code => path.startsWith(`copy.${code}.`)))) };
  }
  function save() {
    if (!canWrite || conflict) return;
    let input: SiteConfig;
    try {
      const copy = languages.flatMap(code => {
        const value = config.copy[code] ?? emptyCopy();
        const hasReference = Object.keys(references ?? {}).some(path => path.startsWith(`copy.${code}.`));
        return code === config.defaultLanguage || hasReference || [value.name, value.description, value.seo.title, value.seo.description].some(field => field.trim())
          ? [[code, value] as const] : [];
      });
      input = parseSiteDraftConfig({ ...config, copy: Object.fromEntries(copy) }, referenceInput().metadataReferences);
    }
    catch { setError("admin.site.invalid"); return; }
    void run(async () => {
      const preview = parseSiteImpact(await request("/api/site/language-impact/preview", "POST", { config: input, ...baseline, ...extensionChanges, ...referenceInput() }));
      if (preview.impact.requiresConfirmation) setReview({ input, preview });
      else await submit(input);
    });
  }
  function compare() { void run(async () => setLatest(parseManagedSite(await request("/api/site")))); }
  function adopt() {
    if (!latest || !canWrite || pending) return;
    setExtensions(latest.extensions); setExtensionChanges({});
    setReferences(latest.metadataReferences);
    setConfig(structuredClone(latest.config)); setBaseline(siteEditBaseline(latest)); setLatest(null); setConflict(false); setError(""); setDirty(false); setReview(null);
  }
  const returnFocus = (event: Event) => { event.preventDefault(); (conflict ? compareButton : saveButton).current?.focus(); };

  function selectSection(section: Section) {
    setActiveSection(section);
    if (section !== "home" && !onHome) return;
    const url = new URL(window.location.href);
    if (section === "home") url.searchParams.set("tab", "home");
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">{text("admin.ui.sitesettings")}</h2>
          <p className="text-sm text-muted-foreground">{text(onHome ? "admin.homecopy.description" : "admin.ui.generalbrandseoandlanguagesettingsmanage")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {showNavigation && <Button asChild size="sm" variant="outline"><Link href="/site/navigation">{zh ? "导航菜单" : "Navigation menu"}</Link></Button>}
          {!onHome && <Button ref={saveButton} size="sm" onClick={save} disabled={!canWrite || pending || conflict}><Save className="size-4" />{pending ? text("admin.ui.saving") : text("admin.ui.saveall")}</Button>}
        </div>
      </div>
      {!onHome && error && <Alert variant="destructive"><AlertDescription>{text(error)}</AlertDescription></Alert>}
      {!onHome && conflict && <div className="flex flex-wrap gap-2"><Button ref={compareButton} variant="outline" disabled={pending} onClick={compare}>{text("admin.content.comparelatest")}</Button><Button variant="outline" disabled={pending} onClick={() => { setConflict(false); setError(""); }}>{text("admin.site.previewagain")}</Button></div>}
      {!onHome && notice && <Alert><AlertDescription>{text("admin.ui.saved")}</AlertDescription></Alert>}
      {!onHome && !canWrite && <p className="text-sm text-muted-foreground">{text("admin.site.readonly")}</p>}
      <Tabs value={activeSection} onValueChange={value => selectSection(value as Section)}>
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="brand">{text("admin.ui.brand")}</TabsTrigger>
          {homePanel && <TabsTrigger value="home">{text("admin.homecopy.heading")}</TabsTrigger>}
          <TabsTrigger value="seo">SEO</TabsTrigger>
          <TabsTrigger value="languages">{text("admin.ui.language2")}</TabsTrigger>
          {!!extensionSchema?.fields.length && <TabsTrigger value="extensions">{text("admin.content.system.extensions")}</TabsTrigger>}
        </TabsList>
        {homePanel && <TabsContent value="home" forceMount className="data-[state=inactive]:hidden">{homePanel}</TabsContent>}
        <TabsContent value="brand">
          <Card>
            <CardHeader><CardTitle>{text("admin.ui.brand")}</CardTitle></CardHeader>
            <CardContent>
              <fieldset disabled={!canWrite || pending} className="space-y-6">
                {languages.map(code => (
                  <div key={code} className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor={`site-name-${code}`}>{text("admin.site.name", { language: languageName(code) })}</Label>
                      {referenceField(`copy.${code}.name`, { type: "text", maxLength: 120 },
                        <Input id={`site-name-${code}`} maxLength={120} value={config.copy[code]?.name ?? ""} onChange={event => setCopy(code, value => ({ ...value, name: event.target.value }))} />,
                        code, config.copy[code]?.name ?? "")}
                      {code !== config.defaultLanguage && <p className="text-xs text-muted-foreground">{text("admin.site.fallback")}</p>}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`site-description-${code}`}>{text("admin.site.description", { language: languageName(code) })}</Label>
                      {referenceField(`copy.${code}.description`, { type: "text", maxLength: 500 },
                        <Textarea id={`site-description-${code}`} maxLength={500} value={config.copy[code]?.description ?? ""} onChange={event => setCopy(code, value => ({ ...value, description: event.target.value }))} />,
                        code, config.copy[code]?.description ?? "", true)}
                    </div>
                  </div>
                ))}
                <div className="space-y-2">
                  <Label htmlFor="brand-logo">Logo</Label>
                  {referenceField("logoUrl", { type: "image" }, <div className="flex flex-wrap items-start gap-3">
                    <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/30">{config.logoUrl ? <img src={config.logoUrl} alt="Logo" className="h-full w-full object-contain" /> : <ImagePlus className="size-5 text-muted-foreground" />}</div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <Button size="sm" variant="outline" onClick={() => setPickerTarget("logo")} disabled={!canReadMedia}>{text("admin.ui.choosefrommedialibrary")}</Button>
                      <Input id="brand-logo" maxLength={500} value={config.logoUrl} onChange={event => update(value => ({ ...value, logoUrl: event.target.value }))} placeholder="/api/proxy/file/…" />
                      <p className="text-xs text-muted-foreground">{text("admin.ui.useapublicmediaurl")}</p>
                    </div>
                  </div>)}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="brand-public-url">{text("admin.ui.publicurl")}</Label>
                  <Input id="brand-public-url" maxLength={500} value={config.publicUrl} onChange={event => update(value => ({ ...value, publicUrl: event.target.value }))} placeholder="https://blog.example.com" />
                </div>
              </fieldset>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="seo">
          <Card>
            <CardHeader><CardTitle>SEO</CardTitle></CardHeader>
            <CardContent>
              <fieldset disabled={!canWrite || pending} className="space-y-6">
                {languages.map(code => (
                  <div key={code} className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor={`site-seo-title-${code}`}>{text("admin.site.seotitle", { language: languageName(code) })}</Label>
                      {referenceField(`copy.${code}.seo.title`, { type: "text", maxLength: 200 },
                        <Input id={`site-seo-title-${code}`} maxLength={200} value={config.copy[code]?.seo.title ?? ""} onChange={event => setCopy(code, value => ({ ...value, seo: { ...value.seo, title: event.target.value } }))} placeholder={text("admin.ui.defaultstothesitename")} />,
                        code, config.copy[code]?.seo.title ?? "")}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`site-seo-description-${code}`}>{text("admin.site.seodescription", { language: languageName(code) })}</Label>
                      {referenceField(`copy.${code}.seo.description`, { type: "text", maxLength: 500 },
                        <Textarea id={`site-seo-description-${code}`} maxLength={500} value={config.copy[code]?.seo.description ?? ""} onChange={event => setCopy(code, value => ({ ...value, seo: { ...value.seo, description: event.target.value } }))} placeholder={text("admin.ui.defaultstothesitedescription")} />,
                        code, config.copy[code]?.seo.description ?? "", true)}
                    </div>
                  </div>
                ))}
                <div className="space-y-2">
                  <Label htmlFor="site-seo-image">{text("admin.ui.sharingimagealllanguages")}</Label>
                  {referenceField("seo.imageUrl", { type: "image" }, <div className="flex flex-wrap items-start gap-3">
                    <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/30">{config.seo.imageUrl ? <img src={config.seo.imageUrl} alt={text("admin.ui.seoimage")} className="h-full w-full object-cover" /> : <ImagePlus className="size-5 text-muted-foreground" />}</div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <Button size="sm" variant="outline" onClick={() => setPickerTarget("seo")} disabled={!canReadMedia}>{text("admin.ui.choosefrommedialibrary")}</Button>
                      <Input id="site-seo-image" maxLength={500} value={config.seo.imageUrl} onChange={event => update(value => ({ ...value, seo: { imageUrl: event.target.value } }))} placeholder="/api/proxy/file/…" />
                    </div>
                  </div>)}
                </div>
              </fieldset>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="languages">
          <Card>
            <CardHeader><CardTitle>{text("admin.ui.languagesettings")}</CardTitle></CardHeader>
            <CardContent>
              <fieldset disabled={!canWrite || pending} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="site-default-language">{text("admin.ui.defaultlanguage")}</Label>
                  <Select value={config.defaultLanguage} onValueChange={language => update(value => ({ ...value, defaultLanguage: language }))} disabled={!canWrite || pending}>
                    <SelectTrigger id="site-default-language" className="w-48"><SelectValue /></SelectTrigger>
                    <SelectContent>{languages.map(code => <SelectItem key={code} value={code}>{languageName(code)}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>{text("admin.ui.enabledlanguages")}</Label>
                  <div className="flex flex-wrap gap-2">
                    {knownLanguages.map(code => (
                      <label key={code} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                        <Checkbox checked={languages.includes(code)} disabled={!canWrite || pending || (languages.length === 1 && languages.includes(code))} onCheckedChange={() => toggleLanguage(code)} />
                        {languageName(code)}
                      </label>
                    ))}
                  </div>
                  {canWrite && <LanguagePicker label={text("admin.site.addlanguage")} exclude={languages} disabled={pending} onChange={addLanguage} />}
                  <p className="text-xs text-muted-foreground">{text("admin.site.languageshelp")}</p>
                </div>
              </fieldset>
            </CardContent>
          </Card>
        </TabsContent>
        {!!extensionSchema?.fields.length && <TabsContent value="extensions">
          <SystemContentValues fields={extensionSchema.fields} values={{ ...extensions, ...extensionChanges.extensions }} disabled={!canWrite || pending} language={config.defaultLanguage} languages={languages}
            onChange={(key, value) => {
              setExtensionChanges(previous => changeExtensionValue(extensionSchema, previous, key, value));
              setDirty(true); setNotice(false); setReview(null);
            }} />
        </TabsContent>}
      </Tabs>
      {!onHome && <p className="text-xs text-muted-foreground">{text("admin.ui.savedsettingsupdatetheportalbrandmetadata")}</p>}
      <MediaPicker purpose="site-brand" open={pickerTarget !== null} onOpenChange={open => { if (!open) setPickerTarget(null); }} onPick={onPick} canWrite={canWrite && canUploadMedia} />
      <Dialog open={!!review} onOpenChange={open => { if (!open && !pending) setReview(null); }}><DialogContent closeDisabled={pending} onCloseAutoFocus={returnFocus} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{text("admin.site.impacttitle")}</DialogTitle><DialogDescription>{text("admin.site.impacthint")}</DialogDescription></DialogHeader>
        {review && <div className="space-y-3 text-sm">
          <p>{text("admin.site.disabledlanguages", { value: review.preview.impact.disabledLanguages.map(languageName).join(", ") })}</p>
          {review.preview.impact.defaultLanguage.before !== review.preview.impact.defaultLanguage.after && <p>{text("admin.site.defaultchange", { before: languageName(review.preview.impact.defaultLanguage.before), after: languageName(review.preview.impact.defaultLanguage.after) })}</p>}
          <p>{text("admin.site.articleimpact", { count: review.preview.impact.affectedArticles })}</p>
          {review.preview.impact.affectedLanguages.map(row => <p key={row.language} className="break-words">{languageName(row.language)}: {row.publishedArticles}</p>)}
          {!!review.preview.impact.removedCopyLanguages.length && <p className="text-destructive">{text("admin.site.copyremoved", { value: review.preview.impact.removedCopyLanguages.map(languageName).join(", ") })}</p>}
        </div>}
        <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setReview(null)}>{text("admin.content.keepinput")}</Button><Button disabled={pending || !canWrite} onClick={() => { if (review) void run(() => submit(review.input, review.preview.confirmation)); }}>{text("admin.site.confirmchange")}</Button></DialogFooter>
      </DialogContent></Dialog>
      <Dialog open={!!latest} onOpenChange={open => { if (!open && !pending) setLatest(null); }}><DialogContent closeDisabled={pending} onCloseAutoFocus={returnFocus} className="max-h-[85vh] w-[min(92vw,60rem)] overflow-y-auto">
        <DialogHeader><DialogTitle>{text("admin.content.comparetitle")}</DialogTitle><DialogDescription>{text("admin.content.comparehint")}</DialogDescription></DialogHeader>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <section className="min-w-0 space-y-2"><h3 className="text-sm font-medium">{text("admin.content.yourinput")}</h3><p className="text-xs text-muted-foreground">{baselineLabel(baseline)}</p><pre className="max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-all rounded-md border p-3 text-xs">{JSON.stringify(config, null, 2)}</pre></section>
          <section className="min-w-0 space-y-2"><h3 className="text-sm font-medium">{text("admin.content.serverinput")}</h3><p className="text-xs text-muted-foreground">{latest && baselineLabel(siteEditBaseline(latest))}</p><pre className="max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-all rounded-md border p-3 text-xs">{JSON.stringify(latest?.config, null, 2)}</pre></section>
        </div>
        <DialogFooter><Button variant="outline" disabled={pending} onClick={() => setLatest(null)}>{text("admin.content.keepinput")}</Button><Button disabled={pending || !canWrite} onClick={adopt}>{text("admin.content.adoptserver")}</Button></DialogFooter>
      </DialogContent></Dialog>
    </div>
  );
}
