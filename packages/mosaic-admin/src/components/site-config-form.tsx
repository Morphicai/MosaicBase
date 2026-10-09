"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Plus, Save, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { MediaPicker } from "@/components/media-picker";
import type { LocalizedCopy, MediaPick, SiteConfig, SiteHighlight, SiteLink } from "@/lib/contracts";

type Props = {
  initial: SiteConfig;
  canWrite: boolean;
};

type Section = "brand" | "home" | "navigation" | "footer" | "seo" | "languages";

const SECTIONS: { key: Section; label: string; scope: string }[] = [
  { key: "brand", label: "品牌", scope: "不分语言 · 站点名称 / Logo / 公开地址" },
  { key: "home", label: "首页", scope: "按语言 · 欢迎区标题/介绍/按钮/3 条亮点" },
  { key: "navigation", label: "导航", scope: "按语言 · 页首链接（最多 8 条）" },
  { key: "footer", label: "页脚", scope: "按语言 · 文案 + 版权 / 链接（最多 8 条）" },
  { key: "seo", label: "SEO", scope: "默认标题 / 默认描述 / 索引图片（不分语言）" },
  { key: "languages", label: "语言", scope: "默认语言与启用语言（启停字段）" },
];

const DEFAULT_HIGHLIGHT_ICONS = ["Zap", "FileText", "Shield"] as const;

function emptyCopy(): LocalizedCopy {
  return {
    name: "", description: "",
    home: { eyebrow: "", title: "", description: "", imageUrl: "", action: { label: "", href: "" }, highlights: DEFAULT_HIGHLIGHT_ICONS.map(icon => ({ title: "", description: "", icon })) },
    navigation: [],
    footer: { text: "", links: [] },
    seo: { title: "", description: "" },
  };
}

/** 把 SiteConfig 的 copy 按启语言补齐（缺失的返回占位空表，便于 UI 工作但存储时不空 copy） */
function cloneConfig(config: SiteConfig): SiteConfig {
  return JSON.parse(JSON.stringify(config ?? {})) as SiteConfig;
}

/** 从照片 URL 提取路径形态（需要 /api/proxy/file/&lt;key&gt;；其他形态的 URL 不允许但服务会拒） */
function fileKeyOf(url: string): string | null {
  try { const u = new URL(url, "http://localhost:8090"); return u.pathname.startsWith("/api/proxy/file/") ? u.pathname.slice("/api/proxy/file/".length) : null; }
  catch { return null; }
}

/** URL 是唯一真正可直接拼 proxy 的位置；其他形态被后端拒绝 */
function isMediaUrl(v: string): boolean {
  return typeof v === "string" && v.startsWith("/api/proxy/file/") || v.startsWith("http");
}

export function SiteConfigForm({ initial, canWrite }: Props) {
  const router = useRouter();
  const [config, setConfig] = useState<SiteConfig>(() => {
    const c = cloneConfig(initial);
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

  const languages = config.enabledLanguages ?? [];
  const defaultLang = config.defaultLanguage || languages[0] || "zh-CN";

  function save() {
    setError(""); setNotice("");
    // 只提交当前写，空字段本身合法（由后端 parseSiteConfig 决定拒绝或接受）。
    fetch("/api/site", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: window.location.origin },
      body: JSON.stringify(config),
    })
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { setError(data.message || data.error || "保存失败"); return; }
        setConfig(data);
        setDirty(false);
        setNotice("已保存");
        start(() => router.refresh());
      })
      .catch(() => setError("网络错误，稍后重试"));
  }

  function setBrand<K extends keyof SiteConfig>(k: K, v: SiteConfig[K]) {
    setConfig(c => ({ ...c, [k]: v }));
    setDirty(true);
  }

  function setCopy(code: string, mutate: (copy: LocalizedCopy) => LocalizedCopy) {
    setConfig(c => ({
      ...c,
      copy: { ...c.copy, [code]: mutate(c.copy[code] ?? emptyCopy()) },
    }));
    setDirty(true);
  }

  function setCopyField<K extends keyof LocalizedCopy>(code: string, k: K, v: LocalizedCopy[K]) {
    setCopy(code, copy => ({ ...copy, [k]: v }));
  }

  function setHomeField(code: string, k: keyof LocalizedCopy["home"], v: string) {
    setCopy(code, copy => ({ ...copy, home: { ...copy.home, [k]: v } as LocalizedCopy["home"] }));
  }

  function setHomeAction(code: string, k: keyof SiteLink, v: string) {
    setCopy(code, copy => ({ ...copy, home: { ...copy.home, action: { ...copy.home.action, [k]: v } } }));
  }

  function setHighlight(code: string, idx: number, k: keyof SiteHighlight, v: string) {
    setCopy(code, copy => {
      const list = [...copy.home.highlights];
      list[idx] = { ...list[idx], [k]: v };
      return { ...copy, home: { ...copy.home, highlights: list } };
    });
  }

  function addLink(list: SiteLink[], setList: (v: SiteLink[]) => void) {
    setList([...list, { label: "", href: "" }]);
  }
  function updateLink(list: SiteLink[], idx: number, k: keyof SiteLink, v: string, setList: (v: SiteLink[]) => void) {
    const next = [...list]; next[idx] = { ...next[idx], [k]: v }; setList(next);
  }
  function removeLink(list: SiteLink[], idx: number, setList: (v: SiteLink[]) => void) {
    setList(list.filter((_, i) => i !== idx));
  }

  function openPicker(setter: (url: string) => void) {
    if (!canWrite) return;
    setPickerSetter(() => setter);
    setPickerOpen(true);
  }
  function onPick(pick: MediaPick) {
    // 拼接成 /api/proxy/file/&lt;fileKey&gt; 的 URL（后端要求该形态才允许被写入）
    const url = `/api/proxy/file/${pick.fileKey}`;
    pickerSetter?.(url);
    setPickerOpen(false);
    setPickerSetter(null);
  }

  const copy = (code: string) => config.copy?.[code] ?? emptyCopy();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-semibold tracking-tight">站点配置</h2>
          <p className="text-sm text-muted-foreground">品牌、首页、导航/页脚、SEO、语言 —— 按语言管理；修改保存后对 Portal 即时生效。</p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={save} disabled={!canWrite || pending}><Save className="size-4" />{pending ? "保存中…" : "保存全部"}</Button>
        </div>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}

      {/* 语言 Tabs（粥品牌 / 首页 / 导航 / 页脚 / SEO 按语言） */}
      <Tabs value={activeSection} onValueChange={v => setActiveSection(v as Section)}>
        <TabsList className="w-full justify-start overflow-x-auto">
          {SECTIONS.map(s => (
            <TabsTrigger key={s.key} value={s.key} className="flex flex-col items-start whitespace-nowrap px-3 py-2">
              <span className="font-medium">{s.label}</span>
              <span className="text-[10px] text-muted-foreground">{s.scope}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {/* 品牌（不分语言） */}
        <TabsContent value="brand">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">品牌</CardTitle></CardHeader>
            <CardContent className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="brand-name">站点名称</Label>
                <Input id="brand-name" value={config.copy?.[defaultLang]?.name ?? ""} onChange={e => setCopyField(defaultLang, "name", e.target.value)} placeholder="如：Mosaic Base" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="brand-logo">Logo</Label>
                <div className="flex items-center gap-3">
                  <div className="flex size-20 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
                    {config.logoUrl ? <img src={config.logoUrl} alt="Logo" className="h-full w-full object-contain" /> : <ImagePlus className="size-5 text-muted-foreground" />}
                  </div>
                  <div className="space-y-2">
                    <Button size="sm" variant="outline" onClick={() => openPicker(url => setBrand("logoUrl", url))} disabled={!canWrite}>从媒体库选择</Button>
                    <Input value={config.logoUrl || ""} onChange={e => setBrand("logoUrl", e.target.value)} placeholder="/api/proxy/file/…" className="max-w-72" />
                    <p className="text-xs text-muted-foreground">公开媒体 URL；其他形态会被保存时拒绝</p>
                  </div>
                </div>
              </div>
              <div className="space-y-2 lg:col-span-2">
                <Label htmlFor="brand-public-url">公开地址</Label>
                <Input id="brand-public-url" value={config.publicUrl || ""} onChange={e => setBrand("publicUrl", e.target.value)} placeholder="https://blog.example.com" />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 首页 / 导航 / 页脚 / SEO：按语言切 Tab */}
        {(["home", "navigation", "footer", "seo"] as const).map(sectionKey => (
          <TabsContent key={sectionKey} value={sectionKey}>
            <Tabs defaultValue={defaultLang} className="space-y-4">
              <TabsList>
                {languages.map(lang => (
                  <TabsTrigger key={lang} value={lang}>{lang === "zh-CN" ? "中文" : lang === "en-US" ? "English" : lang}</TabsTrigger>
                ))}
              </TabsList>
              {languages.map(lang => (
                <TabsContent key={lang} value={lang} className="space-y-4">
                  {sectionKey === "home" && <HomeSection code={lang} copy={copy(lang)} setHomeField={(k, v) => setHomeField(lang, k, v)} setHomeAction={(k, v) => setHomeAction(lang, k, v)} setHighlight={(i, k, v) => setHighlight(lang, i, k, v)} openPicker={openPicker} canWrite={canWrite} />}
                  {sectionKey === "navigation" && (
                    <LinkSection
                      title="导航链接"
                      scopeNote="导航直接进页首 HTML 和 sitemap；危险地址（javascript: 等）保存会被拒绝。"
                      links={copy(lang).navigation}
                      setLinks={v => setCopyField(lang, "navigation", v)}
                      openPicker={openPicker}
                      canWrite={canWrite}
                    />
                  )}
                  {sectionKey === "footer" && (
                    <Card>
                      <CardHeader className="pb-3"><CardTitle className="text-base">页脚</CardTitle></CardHeader>
                      <CardContent className="space-y-4">
                        <div className="space-y-2">
                          <Label>页脚文本 / 版权</Label>
                          <textarea rows={3} className="flex w-full rounded-md border bg-background px-3 py-2 text-sm" value={copy(lang).footer.text} onChange={e => setCopy(lang, c => ({ ...c, footer: { ...c.footer, text: e.target.value } }))} placeholder="如 © 2026 Mosaic Base. All rights reserved." />
                        </div>
                        <LinkSection
                          title="页脚链接"
                          embedded
                          links={copy(lang).footer.links}
                          setLinks={v => setCopy(lang, c => ({ ...c, footer: { ...c.footer, links: v } }))}
                          openPicker={openPicker}
                          canWrite={canWrite}
                        />
                      </CardContent>
                    </Card>
                  )}
                  {sectionKey === "seo" && (
                    <Card>
                      <CardHeader className="pb-3"><CardTitle className="text-base">SEO（{lang === "zh-CN" ? "中文" : lang === "en-US" ? "English" : lang}）</CardTitle></CardHeader>
                      <CardContent className="space-y-4">
                        <div className="space-y-2">
                          <Label>默认标题</Label>
                          <Input value={copy(lang).seo.title || ""} onChange={e => setCopy(lang, c => ({ ...c, seo: { ...c.seo, title: e.target.value } } as LocalizedCopy))} placeholder="默认取站点名称" />
                        </div>
                        <div className="space-y-2">
                          <Label>默认描述</Label>
                          <Input value={copy(lang).seo.description || ""} onChange={e => setCopy(lang, c => ({ ...c, seo: { ...c.seo, description: e.target.value } }))} placeholder="默认取站点介绍" />
                        </div>
                        <div className="space-y-2">
                          <Label>索引图片（不分语言）</Label>
                          <div className="flex items-center gap-3">
                            <div className="flex size-20 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
                              {config.seo.imageUrl ? <img src={config.seo.imageUrl} alt="SEO 图片" className="h-full w-full object-cover" /> : <ImagePlus className="size-5 text-muted-foreground" />}
                            </div>
                            <div className="space-y-2">
                              <Button size="sm" variant="outline" onClick={() => openPicker(url => setBrand("seo", { ...config.seo, imageUrl: url }))} disabled={!canWrite}>从媒体库选择</Button>
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </TabsContent>
              ))}
            </Tabs>
          </TabsContent>
        ))}

        {/* 语言设置 */}
        <TabsContent value="languages">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">语言设置</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>默认语言</Label>
                <Select value={defaultLang} onValueChange={v => setBrand("defaultLanguage", v)}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>{["zh-CN", "en-US"].map(l => <SelectItem key={l} value={l}>{l === "zh-CN" ? "中文" : "English"}</SelectItem>)}</SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">启用该语言后必须有 copy；没有 copy 不伪装已启用</p>
              </div>
              <div className="space-y-2">
                <Label>启用语言（多选）</Label>
                <div className="flex flex-wrap gap-2">
                  {["zh-CN", "en-US"].map(l => {
                    const enabled = languages.includes(l);
                    return (
                      <label key={l} className={"flex items-center gap-2 rounded-md border px-3 py-2 text-sm " + (enabled ? "border-primary/40 bg-primary/5" : "")}>
                        <input type="checkbox" checked={enabled} onChange={() => setBrand("enabledLanguages", enabled ? languages.filter(x => x !== l) : [...languages, l])} />
                        {l === "zh-CN" ? "中文" : "English"}
                        {enabled && <Badge variant="secondary">已启用</Badge>}
                      </label>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">当前启用语言是 {languages.length ? languages.join(", ") : "（未启用）"}；启用后未设置 copy 的语言会显示为「缺 copy」</p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* 底部保存条 */}
      <div className="sticky bottom-4 -mx-6 -mb-6 mt-4 rounded-xl border bg-background/95 px-6 py-3 shadow-md backdrop-blur-sm lg:px-8">
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">修改保存后对 Portal 的页头、页脚、首页、SEO、hreflang 即时生效；不在默认语言下的 copy 会被回退到默认语言的 copy。</p>
          <Button size="sm" onClick={save} disabled={!canWrite || pending}><Save className="size-4" />{pending ? "保存中…" : "保存全部"}</Button>
        </div>
      </div>

      <MediaPicker open={pickerOpen} onOpenChange={setPickerOpen} onPick={onPick} canWrite={canWrite} />
    </div>
  );
}

/* ── 首页按语言子表单 ───────────────────────────────────────────────── */
function HomeSection({ code, copy, setHomeField, setHomeAction, setHighlight, openPicker, canWrite }: {
  code: string;
  copy: LocalizedCopy;
  setHomeField: (k: keyof LocalizedCopy["home"], v: string) => void;
  setHomeAction: (k: keyof SiteLink, v: string) => void;
  setHighlight: (i: number, k: keyof SiteHighlight, v: string) => void;
  openPicker: (setter: (url: string) => void) => void;
  canWrite: boolean;
}) {
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">首页（{code === "zh-CN" ? "中文" : code === "en-US" ? "English" : code}）</CardTitle></CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3">
          <Label>欢迎区</Label>
          <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
            <div className="flex items-center justify-center rounded-md border bg-muted/30">
              {copy.home.imageUrl ? <img src={copy.home.imageUrl} alt="首页图" className="max-h-32 w-full object-cover" /> : <ImagePlus className="size-8 text-muted-foreground" />}
            </div>
            <div className="space-y-3">
              <div className="space-y-1.5"><Label>主标题</Label><Input value={copy.home.title} onChange={e => setHomeField("title", e.target.value)} placeholder="如：自部署应用平台" /></div>
              <div className="space-y-1.5"><Label>介绍</Label><textarea rows={3} className="flex w-full rounded-md border bg-background px-3 py-2 text-sm" value={copy.home.description} onChange={e => setHomeField("description", e.target.value)} placeholder="一两句介绍把访客引到关键动作" /></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5"><Label>按钮文字</Label><Input value={copy.home.action.label} onChange={e => setHomeAction("label", e.target.value)} placeholder="如：立即开始" /></div>
                <div className="space-y-1.5"><Label>按钮链接</Label><Input value={copy.home.action.href} onChange={e => setHomeAction("href", e.target.value)} placeholder="/blog 或完整 URL（不支持 javascript:）" /></div>
              </div>
              <Button size="sm" variant="outline" onClick={() => openPicker(url => setHomeField("imageUrl", url))} disabled={!canWrite}><ImagePlus className="size-4" />更换首页图</Button>
            </div>
          </div>
        </div>
        <div className="space-y-3">
          <Label>3 条亮点</Label>
          <div className="space-y-3">
            {copy.home.highlights.map((h, i) => (
              <div key={i} className="grid gap-3 rounded-md border bg-muted/20 px-4 py-3 sm:grid-cols-[7rem_1fr_1fr_auto]">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">{i + 1}. {h.icon}</div>
                <div className="space-y-1.5"><Label className="sr-only">亮点标题 {i + 1}</Label><Input value={h.title} onChange={e => setHighlight(i, "title", e.target.value)} placeholder="亮点标题" /></div>
                <div className="space-y-1.5"><Label className="sr-only">亮点描述 {i + 1}</Label><Input value={h.description} onChange={e => setHighlight(i, "description", e.target.value)} placeholder="一句话描述" /></div>
                <div className="hidden sm:block" />
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">不足 3 条会按图标循环补齐；清理客控加独克制（3 条默认值）即可 3 条统一维护。</p>
        </div>
      </CardContent>
    </Card>
  );
}

/* ── 链接网址子表单 ─────────────────────────────────────────────────── */
function LinkSection({ title, embedded = false, links, setLinks, scopeNote, openPicker }: {
  title: string; embedded?: boolean; links: SiteLink[]; setLinks: (v: SiteLink[]) => void; scopeNote?: string; openPicker: (setter: (url: string) => void) => void; canWrite: boolean;
}) {
  const Wrapper = embedded ? "div" : Card;
  const WrapperContent = embedded ? "div" : CardContent;
  return (
    <Wrapper>
      {!embedded && <CardHeader className="pb-3"><CardTitle className="text-base">{title}</CardTitle></CardHeader>}
      <WrapperContent className={embedded ? "space-y-3" : "space-y-3 p-0"}>
        {scopeNote && <p className="text-xs text-muted-foreground">{scopeNote}</p>}
        <div className="space-y-2">
          {links.map((l, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input value={l.label} onChange={e => {
                const next = [...links]; next[i] = { ...next[i], label: e.target.value }; setLinks(next);
              }} placeholder="文字" className="max-w-36" aria-label={`链接文字 ${i + 1}`} />
              <Input value={l.href} onChange={e => {
                const next = [...links]; next[i] = { ...next[i], href: e.target.value }; setLinks(next);
              }} placeholder="/blog 或完整 URL" aria-label={`链接地址 ${i + 1}`} className="flex-1" />
              <Button size="icon" variant="ghost" aria-label={`删除链接 ${i + 1}`} onClick={() => setLinks(links.filter((_, x) => x !== i))}><Trash2 className="size-4" /></Button>
            </div>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={() => setLinks([...links, { label: "", href: "" }])}><Plus className="size-4" />新增链接</Button>
        <p className="text-xs text-muted-foreground">最多 8 条；每条链接的文字与地址都不能为空；外部链接必须是完整 URL。</p>
      </WrapperContent>
    </Wrapper>
  );
}
