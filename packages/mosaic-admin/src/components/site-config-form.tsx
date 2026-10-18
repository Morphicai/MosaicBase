"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseSiteConfig } from "@mosaic-base/site-contract";
import { ImagePlus, Save } from "lucide-react";
import { useInterfaceText } from "@/components/providers";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { MediaPicker } from "@/components/media-picker";
import type { LocalizedCopy, MediaPick, SiteConfig } from "@/lib/contracts";
import type { InterfaceKey } from "@/lib/interface-text";

type Props = { initial: SiteConfig; canWrite: boolean; canReadMedia: boolean; canUploadMedia: boolean };
type Section = "brand" | "seo" | "languages";
const emptyCopy = (): LocalizedCopy => ({ name: "", description: "", seo: { title: "", description: "" } });

export function SiteConfigForm({ initial, canWrite, canReadMedia, canUploadMedia }: Props) {
  const text = useInterfaceText();
  const router = useRouter();
  const [config, setConfig] = useState<SiteConfig>(() => structuredClone(initial));
  const [activeSection, setActiveSection] = useState<Section>("brand");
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
  const knownLanguages = Array.from(new Set(["en-US", "zh-CN", ...initial.enabledLanguages]));

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function update(mutate: (value: SiteConfig) => SiteConfig) {
    if (!canWrite || pending) return;
    setConfig(mutate); setDirty(true); setNotice(false);
  }
  function setCopy(code: string, mutate: (value: LocalizedCopy) => LocalizedCopy) {
    update(value => ({ ...value, copy: { ...value.copy, [code]: mutate(value.copy[code] ?? emptyCopy()) } }));
  }
  function toggleLanguage(code: string) {
    update(value => {
      const enabledLanguages = value.enabledLanguages.includes(code) ? value.enabledLanguages.filter(item => item !== code) : [...value.enabledLanguages, code];
      if (!enabledLanguages.length) return value;
      return { ...value, enabledLanguages, defaultLanguage: enabledLanguages.includes(value.defaultLanguage) ? value.defaultLanguage : enabledLanguages[0], copy: Object.fromEntries(Object.entries(value.copy).filter(([key]) => enabledLanguages.includes(key))) };
    });
  }
  function onPick(pick: MediaPick) {
    if (pickerTarget === "logo") update(value => ({ ...value, logoUrl: pick.url }));
    else if (pickerTarget === "seo") update(value => ({ ...value, seo: { imageUrl: pick.url } }));
    setPickerTarget(null);
  }

  async function save() {
    if (!canWrite || savingRef.current || pending) return;
    setError(""); setNotice(false);
    let input: SiteConfig;
    try {
      input = parseSiteConfig({ ...config, copy: Object.fromEntries(Object.entries(config.copy).filter(([code, value]) => languages.includes(code) && (code === config.defaultLanguage || [value.name, value.description, value.seo.title, value.seo.description].some(field => field.trim())))) });
    } catch { setError("admin.site.invalid"); return; }
    savingRef.current = true; setSaving(true);
    try {
      const response = await fetch("/api/site", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(15000) });
      if (!response.ok) { setError(response.status === 400 ? "admin.site.invalidmedia" : "admin.site.savefailed"); return; }
      const saved = parseSiteConfig(await response.json());
      setConfig(saved); setDirty(false); setNotice(true); start(() => router.refresh());
    } catch { setError("admin.site.savefailed"); }
    finally { savingRef.current = false; setSaving(false); }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">{text("admin.ui.sitesettings")}</h2>
          <p className="text-sm text-muted-foreground">{text("admin.ui.generalbrandseoandlanguagesettingsmanage")}</p>
        </div>
        <Button size="sm" onClick={save} disabled={!canWrite || pending}><Save className="size-4" />{pending ? text("admin.ui.saving") : text("admin.ui.saveall")}</Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{text(error)}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{text("admin.ui.saved")}</AlertDescription></Alert>}
      {!canWrite && <p className="text-sm text-muted-foreground">{text("admin.site.readonly")}</p>}
      <Tabs value={activeSection} onValueChange={value => setActiveSection(value as Section)}>
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="brand">{text("admin.ui.brand")}</TabsTrigger>
          <TabsTrigger value="seo">SEO</TabsTrigger>
          <TabsTrigger value="languages">{text("admin.ui.language2")}</TabsTrigger>
        </TabsList>
        <TabsContent value="brand">
          <Card>
            <CardHeader><CardTitle>{text("admin.ui.brand")}</CardTitle></CardHeader>
            <CardContent>
              <fieldset disabled={!canWrite || pending} className="space-y-6">
                {languages.map(code => (
                  <div key={code} className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor={`site-name-${code}`}>{text("admin.site.name", { language: languageName(code) })}</Label>
                      <Input id={`site-name-${code}`} maxLength={120} value={config.copy[code]?.name ?? ""} onChange={event => setCopy(code, value => ({ ...value, name: event.target.value }))} />
                      {code !== config.defaultLanguage && <p className="text-xs text-muted-foreground">{text("admin.site.fallback")}</p>}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`site-description-${code}`}>{text("admin.site.description", { language: languageName(code) })}</Label>
                      <Textarea id={`site-description-${code}`} maxLength={500} value={config.copy[code]?.description ?? ""} onChange={event => setCopy(code, value => ({ ...value, description: event.target.value }))} />
                    </div>
                  </div>
                ))}
                <div className="space-y-2">
                  <Label htmlFor="brand-logo">Logo</Label>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/30">{config.logoUrl ? <img src={config.logoUrl} alt="Logo" className="h-full w-full object-contain" /> : <ImagePlus className="size-5 text-muted-foreground" />}</div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <Button size="sm" variant="outline" onClick={() => setPickerTarget("logo")} disabled={!canReadMedia}>{text("admin.ui.choosefrommedialibrary")}</Button>
                      <Input id="brand-logo" maxLength={500} value={config.logoUrl} onChange={event => update(value => ({ ...value, logoUrl: event.target.value }))} placeholder="/api/proxy/file/…" />
                      <p className="text-xs text-muted-foreground">{text("admin.ui.useapublicmediaurl")}</p>
                    </div>
                  </div>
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
                      <Input id={`site-seo-title-${code}`} maxLength={200} value={config.copy[code]?.seo.title ?? ""} onChange={event => setCopy(code, value => ({ ...value, seo: { ...value.seo, title: event.target.value } }))} placeholder={text("admin.ui.defaultstothesitename")} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`site-seo-description-${code}`}>{text("admin.site.seodescription", { language: languageName(code) })}</Label>
                      <Textarea id={`site-seo-description-${code}`} maxLength={500} value={config.copy[code]?.seo.description ?? ""} onChange={event => setCopy(code, value => ({ ...value, seo: { ...value.seo, description: event.target.value } }))} placeholder={text("admin.ui.defaultstothesitedescription")} />
                    </div>
                  </div>
                ))}
                <div className="space-y-2">
                  <Label htmlFor="site-seo-image">{text("admin.ui.sharingimagealllanguages")}</Label>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/30">{config.seo.imageUrl ? <img src={config.seo.imageUrl} alt={text("admin.ui.seoimage")} className="h-full w-full object-cover" /> : <ImagePlus className="size-5 text-muted-foreground" />}</div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <Button size="sm" variant="outline" onClick={() => setPickerTarget("seo")} disabled={!canReadMedia}>{text("admin.ui.choosefrommedialibrary")}</Button>
                      <Input id="site-seo-image" maxLength={500} value={config.seo.imageUrl} onChange={event => update(value => ({ ...value, seo: { imageUrl: event.target.value } }))} placeholder="/api/proxy/file/…" />
                    </div>
                  </div>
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
                  <p className="text-xs text-muted-foreground">{text("admin.site.languageshelp")}</p>
                </div>
              </fieldset>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
      <p className="text-xs text-muted-foreground">{text("admin.ui.savedsettingsupdatetheportalbrandmetadata")}</p>
      <MediaPicker purpose="site-brand" open={pickerTarget !== null} onOpenChange={open => { if (!open) setPickerTarget(null); }} onPick={onPick} canWrite={canWrite && canUploadMedia} />
    </div>
  );
}
