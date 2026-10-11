"use client";
import { Checkbox } from "@/components/ui/checkbox";
import { useInterfaceText } from "@/components/providers";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Save } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { MediaPicker } from "@/components/media-picker";
import type { LocalizedCopy, MediaPick, SiteConfig } from "@/lib/contracts";

type Props = {
  initial: SiteConfig;
  canWrite: boolean;
};

type Section = "brand" | "seo" | "languages";



const emptyCopy = (): LocalizedCopy => ({ name: "", description: "", seo: { title: "", description: "" } });

export function SiteConfigForm({ initial, canWrite }: Props) {
  const text = useInterfaceText();
  const SECTIONS: { key: Section; label: string; scope: string }[] = [
  { key: "brand", label: text("admin.ui.brand"), scope: text("admin.ui.sitenamelogoandpublicurl") },
  { key: "seo", label: "SEO", scope: text("admin.ui.defaulttitledescriptionandsharingimage") },
  { key: "languages", label: text("admin.ui.language2"), scope: text("admin.ui.defaultandenabledlanguages") },
];
  const router = useRouter();
  const [config, setConfig] = useState<SiteConfig>(() => {
    const c: SiteConfig = JSON.parse(JSON.stringify(initial ?? {}));
    c.copy = c.copy ?? {};
    for (const lang of c.enabledLanguages || []) if (!c.copy[lang]) c.copy[lang] = emptyCopy();
    return c;
  });
  const [activeSection, setActiveSection] = useState<Section>("brand");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, start] = useTransition();
  const [dirty, setDirty] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSetter, setPickerSetter] = useState<null | ((url: string) => void)>(null);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const languages: string[] = config.enabledLanguages || [];
  const defaultLang: string = config.defaultLanguage && languages.includes(config.defaultLanguage) ? config.defaultLanguage : (languages[0] || "zh-CN");

  function setBrand<K extends keyof SiteConfig>(k: K, v: SiteConfig[K]) {
    setConfig(c => ({ ...c, [k]: v }));
    setDirty(true);
  }
  function setCopy(code: string, mutate: (copy: LocalizedCopy) => LocalizedCopy) {
    setConfig(c => ({ ...c, copy: { ...c.copy, [code]: mutate(c.copy[code] ?? emptyCopy()) } }));
    setDirty(true);
  }
  function setCopyField<K extends keyof LocalizedCopy>(code: string, k: K, v: LocalizedCopy[K]) {
    setCopy(code, copy => ({ ...copy, [k]: v }));
  }
  function setSeoField(code: string, kind: "title" | "description", v: string) {
    setCopy(code, copy => ({ ...copy, seo: { ...copy.seo, [kind]: v } }));
  }

  function openPicker(setter: (url: string) => void) {
    if (!canWrite) return;
    setPickerSetter(() => setter);
    setPickerOpen(true);
  }
  function onPick(pick: MediaPick) {
    const url = `/api/proxy/file/${pick.fileKey}`;
    pickerSetter?.(url);
    setPickerOpen(false);
    setPickerSetter(null);
  }

  function save() {
    setError(""); setNotice("");
    start(async () => {
      try {
        const res = await fetch("/api/site", { method: "PUT", headers: { "Content-Type": "application/json", Origin: window.location.origin }, body: JSON.stringify(config) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || data.error || text("admin.ui.couldnotsave"));
        setDirty(false); setNotice(text("admin.ui.saved"));
        router.refresh();
      } catch (e) { setError(e instanceof Error ? e.message : text("admin.ui.couldnotsave")); }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">{text("admin.ui.sitesettings")}</h2>
          <p className="text-sm text-muted-foreground">{text("admin.ui.generalbrandseoandlanguagesettingsmanage")}</p>
        </div>
        <Button size="sm" onClick={save} disabled={!canWrite || pending}><Save className="size-4" />{pending ? text("admin.ui.saving") : text("admin.ui.saveall")}</Button>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}

      <Tabs value={activeSection} onValueChange={value => setActiveSection(value as Section)}>
        <TabsList className="h-auto flex-wrap">{SECTIONS.map(section => <TabsTrigger key={section.key} value={section.key}>{section.label}</TabsTrigger>)}</TabsList>
      </Tabs>
      <p className="text-sm text-muted-foreground">{SECTIONS.find(section => section.key === activeSection)?.scope}</p>

      {activeSection === "brand" && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">{text("admin.ui.brand")}</CardTitle></CardHeader>
          <CardContent className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="brand-name">{text("admin.ui.sitename")}{defaultLang === "zh-CN" ? "中文" : "English"}）</Label>
              <Input id="brand-name" value={config.copy?.[defaultLang]?.name ?? ""} onChange={e => setCopyField(defaultLang, "name", e.target.value)} placeholder={text("admin.ui.forexamplemosaicbase")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="brand-name-en">{defaultLang === "zh-CN" ? text("admin.ui.sitenameenglish") : text("admin.ui.sitenamechinese")}</Label>
              <Input id="brand-name-en" value={config.copy?.[defaultLang === "zh-CN" ? "en-US" : "zh-CN"]?.name ?? ""} onChange={e => setCopyField(defaultLang === "zh-CN" ? "en-US" : "zh-CN", "name", e.target.value)} placeholder={text("admin.ui.forexamplemosaicbase")} />
            </div>
            <div className="space-y-2 lg:col-span-2">
              <Label htmlFor="brand-logo">Logo</Label>
              <div className="flex items-center gap-3">
                <div className="flex size-20 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
                  {config.logoUrl ? <img src={config.logoUrl} alt="Logo" className="h-full w-full object-contain" /> : <ImagePlus className="size-5 text-muted-foreground" />}
                </div>
                <div className="space-y-2">
                  <Button size="sm" variant="outline" onClick={() => openPicker(url => setBrand("logoUrl", url))} disabled={!canWrite}>{text("admin.ui.choosefrommedialibrary")}</Button>
                  <Input value={config.logoUrl || ""} onChange={e => setBrand("logoUrl", e.target.value)} placeholder="/api/proxy/file/…" className="max-w-72" />
                  <p className="text-xs text-muted-foreground">{text("admin.ui.useapublicmediaurl")}</p>
                </div>
              </div>
            </div>
            <div className="space-y-2 lg:col-span-2">
              <Label htmlFor="brand-public-url">{text("admin.ui.publicurl")}</Label>
              <Input id="brand-public-url" value={config.publicUrl || ""} onChange={e => setBrand("publicUrl", e.target.value)} placeholder="https://blog.example.com" />
            </div>
          </CardContent>
        </Card>
      )}

      {activeSection === "seo" && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">SEO</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {languages.map(code => (
              <div key={code} className="space-y-3 rounded-md border bg-muted/20 px-4 py-3">
                <p className="text-sm font-medium">{code === "zh-CN" ? "中文" : code === "en-US" ? "English" : code}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>{text("admin.ui.defaulttitle")}</Label>
                    <Input value={config.copy?.[code]?.seo.title ?? ""} onChange={e => setSeoField(code, "title", e.target.value)} placeholder={text("admin.ui.defaultstothesitename")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>{text("admin.ui.defaultdescription")}</Label>
                    <Input value={config.copy?.[code]?.seo.description ?? ""} onChange={e => setSeoField(code, "description", e.target.value)} placeholder={text("admin.ui.defaultstothesitedescription")} />
                  </div>
                </div>
              </div>
            ))}
            <div className="space-y-2">
              <Label>{text("admin.ui.sharingimagealllanguages")}</Label>
              <div className="flex items-center gap-3">
                <div className="flex size-20 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
                  {config.seo?.imageUrl ? <img src={config.seo.imageUrl} alt={text("admin.ui.seoimage")} className="h-full w-full object-cover" /> : <ImagePlus className="size-5 text-muted-foreground" />}
                </div>
                <div className="space-y-2">
                  <Button size="sm" variant="outline" onClick={() => openPicker(url => setBrand("seo", { ...config.seo, imageUrl: url }))} disabled={!canWrite}>{text("admin.ui.choosefrommedialibrary")}</Button>
                  <Input value={config.seo?.imageUrl || ""} onChange={e => setBrand("seo", { ...config.seo, imageUrl: e.target.value })} placeholder="/api/proxy/file/…" className="max-w-72" />
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {activeSection === "languages" && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">{text("admin.ui.languagesettings")}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>{text("admin.ui.defaultlanguage")}</Label>
              <Select value={defaultLang} onValueChange={v => setBrand("defaultLanguage", v)}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>{languages.map(l => <SelectItem key={l} value={l}>{l === "zh-CN" ? "中文" : l === "en-US" ? "English" : l}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{text("admin.ui.thedefaultfallsbacktothefirst")}</p>
            </div>
            <div className="space-y-2">
              <Label>{text("admin.ui.enabledlanguages")}</Label>
              <div className="flex flex-wrap gap-2">
                {["zh-CN", "en-US"].map(l => {
                  const enabled = languages.includes(l);
                  return (
                    <label key={l} className={"flex items-center gap-2 rounded-md border px-3 py-2 text-sm " + (enabled ? "border-primary/40 bg-primary/5" : "")}>
                      <Checkbox checked={enabled} onCheckedChange={checked => setBrand("enabledLanguages", enabled ? languages.filter(x => x !== l) : [...languages, l])} />
                      {l === "zh-CN" ? "中文" : "English"}
                    </label>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">{text("admin.ui.addsitecopyforeachenabledlanguage")}</p>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="sticky bottom-4 mt-4 rounded-xl border bg-background/95 p-4 shadow-sm backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">{text("admin.ui.savedsettingsupdatetheportalbrandmetadata")}</p>
          <Button size="sm" onClick={save} disabled={!canWrite || pending}><Save className="size-4" />{pending ? text("admin.ui.saving") : text("admin.ui.saveall")}</Button>
        </div>
      </div>

      <MediaPicker open={pickerOpen} onOpenChange={setPickerOpen} onPick={onPick} canWrite={canWrite} />
    </div>
  );
}
