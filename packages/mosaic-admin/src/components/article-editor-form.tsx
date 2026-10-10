"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye, Globe2, ImagePlus, Save, SendHorizonal, X } from "lucide-react";
import { MediaPicker } from "@/components/media-picker";
import type { MediaPick } from "@/lib/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { RichEditor, type RichEditorHandle } from "@/components/editor/rich-editor";
import type { ArticleDraft, ArticleInput, CategoryRow } from "@/lib/contracts";

type Props = {
  mode: "create" | "edit";
  initial?: ArticleDraft;
  categories: CategoryRow[];
  groupPeers?: ArticleDraft[];
  canWrite: boolean;
};

const LANGS = [{ value: "zh-CN", label: "中文" }, { value: "en-US", label: "English" }];

const empty: ArticleInput = {
  title: "", summary: "", content: "", coverImages: [], slug: "",
  categoryId: 0, language: "zh-CN", translationGroup: "", seoTitle: "", seoDescription: "", seoKeywords: "", sortWeight: 0, scheduledAt: null,
};

function toInput(d: ArticleDraft): ArticleInput {
  return {
    title: d.title, summary: d.summary || "", content: d.content || "", coverImages: d.coverImages || [],
    slug: d.slug || "", categoryId: d.categoryId || 0, language: d.language || "zh-CN",
    translationGroup: d.translationGroup || "", seoTitle: d.seoTitle || "", seoDescription: d.seoDescription || "",
    seoKeywords: d.seoKeywords || "", sortWeight: d.sortWeight ?? 0, scheduledAt: d.scheduledAt ?? null,
  };
}

export function ArticleEditorForm({ mode, initial, categories, groupPeers = [], canWrite }: Props) {
  const router = useRouter();
  const [form, setForm] = useState<ArticleInput>(mode === "edit" && initial ? toInput(initial) : empty);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<"cover" | "content">("cover");
  const editorRef = useRef<RichEditorHandle>(null);
  const [, startRefresh] = useTransition();
  const id = initial?.id;
  // 新建后到路由真正跳到编辑页之间有一段窗口（开发模式下要编译新路由）。这期间 `mode` 仍是
  // "create"：若此时再点保存/发布，会按「新建」再创建一篇同 slug 的文章，被后端 409 拒绝，
  // 发布就静默失败。记住本表单已创建出的 id，之后一律按「更新」处理。
  const createdId = useRef<string | undefined>(undefined);
  const currentId = () => id ?? createdId.current;
  const status = initial?.status || "draft";

  const flatCategories = useMemo(() => {
    const out: Array<CategoryRow & { depth: number }> = [];
    const walk = (items: CategoryRow[], depth: number) => {
      for (const c of items) { out.push({ ...c, depth }); if (c.children?.length) walk(c.children, depth + 1); }
    };
    walk(categories, 0);
    return out;
  }, [categories]);

  const currentCategory = flatCategories.find(c => c.id === form.categoryId);

  // 未保存改动提示
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function set<K extends keyof ArticleInput>(k: K, v: ArticleInput[K]) {
    setForm(f => ({ ...f, [k]: v }));
    setDirty(true);
  }

  async function callApi(method: "create" | "update" | "publish" | "archive", input?: ArticleInput) {
    setError(""); setNotice("");
    const url = method === "create" ? "/api/articles" : `/api/articles/${currentId()}`;
    const httpMethod = method === "create" ? "POST" : method === "update" ? "PUT" : method === "publish" ? "POST" : "POST";
    const action = method === "create" || method === "update" ? "" : (method === "publish" ? "/publish" : "/archive");
    const res = await fetch(url + action, {
      method: httpMethod,
      headers: { "Content-Type": "application/json", Origin: window.location.origin },
      body: input ? JSON.stringify(input) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.message || data.error || "操作失败"); return null; }
    return data;
  }

  async function saveDraft() {
    if (!canWrite) return;
    setSaving(true);
    const payload: ArticleInput = { ...form, slug: form.slug || slugify(form.title) };
    const creating = !currentId();
    const data = await callApi(creating ? "create" : "update", payload);
    setSaving(false);
    if (!data) return;
    if (creating && data.id) createdId.current = String(data.id);
    setDirty(false);
    setNotice(creating ? "已创建草稿" : "已保存");
    if (creating && data.id) router.replace(`/articles/editor/${data.id}`);
    else startRefresh(() => router.refresh());
  }

  async function publish() {
    if (!canWrite) return;
    setPublishing(true);
    // 发布前强制保存一次，保证发布的是最新内容
    const creating = !currentId();
    const saved = creating ? await callApi("create", { ...form, slug: form.slug || slugify(form.title) }) : await callApi("update", form);
    if (!saved) { setPublishing(false); return; }
    if (creating && saved.id) createdId.current = String(saved.id);
    const targetId = currentId();
    const res = await fetch(`/api/articles/${targetId}/publish`, { method: "POST", headers: { Origin: window.location.origin } });
    const data = await res.json().catch(() => ({}));
    setPublishing(false);
    if (!res.ok) { setError(data.message || data.error || "发布失败"); return; }
    setDirty(false);
    setNotice("已发布");
    startRefresh(() => router.refresh());
  }

  const peerLanguages = useMemo(() => {
    const map = new Map<string, ArticleDraft>();
    for (const p of groupPeers) map.set(p.language, p);
    return map;
  }, [groupPeers]);

  function onPick(pick: MediaPick) {
    if (pickerTarget === "cover") {
      const limit = currentCategory?.config?.maxCoverImages ?? 3;
      if ((form.coverImages?.length ?? 0) >= limit) { setError(`封面上限为 ${limit} 张`); return; }
      set("coverImages", [...(form.coverImages || []), pick.url]);
    } else {
      // 正文插图：交给编辑器在光标处插入图片节点，onUpdate 会把新 HTML 同步回表单。
      // 编辑器不可用（例如只读）时退回到追加 <img> 到末尾，保证不丢选择。
      const inserted = editorRef.current?.insertImage({ src: pick.url, alt: pick.alt });
      if (!inserted) {
        const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        set("content", (form.content || "") + `\n<p><img src="${esc(pick.url)}" alt="${esc(pick.alt || "")}"></p>`);
      }
    }
    setPickerOpen(false);
  }

  /** 授权预览：BFF 生成 token → 打开 Portal 预览页（当前编辑版本）。 */
  async function openPreviewLink() {
    if (!id) return;
    setError(""); setNotice("");
    const res = await fetch("/api/preview-token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: window.location.origin },
      body: JSON.stringify({ articleId: id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) { setError(data.message || data.error || "生成预览链接失败"); return; }
    const portalBase = process.env.NEXT_PUBLIC_PORTAL_URL || "http://localhost:8086";
    const locale = form.language || "zh-CN";
    const previewUrl = `${portalBase.replace(/\/$/, "")}/${locale}/preview/${encodeURIComponent(form.slug || slugify(form.title) || id)}?token=${encodeURIComponent(data.token)}`;
    window.open(previewUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-6">
      {/* 顶部操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <h2 className="text-2xl font-semibold tracking-tight">{mode === "create" ? "新建文章" : form.title || "编辑文章"}</h2>
            <Badge variant={status === "published" ? "default" : status === "draft" ? "secondary" : "outline"}>{status === "published" ? "已发布" : status === "draft" ? "草稿" : status}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">{mode === "create" ? "创建文章与当前语言版本，保存后即可预览并发布。" : "编辑后保存为新草稿，发布后才会更新对外内容。"}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setPreviewOpen(true)}><Eye className="size-4" />预览</Button>
          {mode === "edit" && initial?.slug && (
            <Button variant="outline" size="sm" onClick={openPreviewLink} disabled={!canWrite}><Globe2 className="size-4" />授权预览</Button>
          )}
          <Button variant="outline" size="sm" onClick={saveDraft} disabled={saving || !canWrite}><Save className="size-4" />{saving ? "保存中…" : "保存草稿"}</Button>
          <Button size="sm" onClick={publish} disabled={publishing || !canWrite}><SendHorizonal className="size-4" />{publishing ? "发布中…" : "发布"}</Button>
        </div>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* 左：内容 */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardContent className="space-y-5 p-6">
              <div className="space-y-2">
                <Label htmlFor="a-title">标题</Label>
                <Input id="a-title" value={form.title} maxLength={200} onChange={e => set("title", e.target.value)} placeholder="文章标题" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="a-summary">摘要</Label>
                <textarea id="a-summary" rows={3} className="flex w-full rounded-md border bg-background px-3 py-2 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" value={form.summary} onChange={e => set("summary", e.target.value)} placeholder="可选；用于列表与 SEO 描述兜底" />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>正文</Label>
                  <div className="flex items-center gap-1">
                    <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={() => { setPickerTarget("content"); setPickerOpen(true); }} disabled={!canWrite}><ImagePlus className="size-3.5" />插图</Button>
                    <Button type="button" size="sm" variant="ghost" className="gap-1.5 text-muted-foreground" onClick={() => setPreviewOpen(true)}><Eye className="size-3.5" />预览渲染</Button>
                  </div>
                </div>
                <RichEditor ref={editorRef} value={form.content} onChange={html => set("content", html)} readOnly={!canWrite} placeholder="输入正文…" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">封面与 SEO</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>封面图片</Label>
                  <span className="text-xs text-muted-foreground">{(form.coverImages?.length ?? 0)} / {currentCategory?.config?.maxCoverImages ?? "—"} 张</span>
                </div>
                <button type="button" onClick={() => { setPickerTarget("cover"); setPickerOpen(true); }} disabled={!canWrite} className="flex w-full items-center gap-3 rounded-md border border-dashed bg-muted/20 px-4 py-3 text-left text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-50">
                  <ImagePlus className="size-4 shrink-0" />
                  <span>从媒体库选择或上传封面</span>
                </button>
                {(form.coverImages?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {form.coverImages!.map((src, i) => (
                      <div key={i} className="relative">
                        <img src={src} alt={`封面 ${i + 1}`} className="h-20 w-32 rounded-md border object-cover" />
                        <button type="button" aria-label="移除封面" onClick={() => set("coverImages", form.coverImages!.filter((_, x) => x !== i))} className="absolute -right-1.5 -top-1.5 rounded-full bg-destructive p-0.5 text-destructive-foreground"><X className="size-3" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5"><Label htmlFor="a-seo-title">SEO 标题</Label><Input id="a-seo-title" value={form.seoTitle || ""} maxLength={100} onChange={e => set("seoTitle", e.target.value)} placeholder="默认取标题" /></div>
                <div className="space-y-1.5"><Label htmlFor="a-slug">Slug</Label><Input id="a-slug" value={form.slug} maxLength={200} onChange={e => set("slug", e.target.value)} placeholder="默认由标题生成" /></div>
              </div>
              <div className="space-y-1.5"><Label htmlFor="a-seo-desc">SEO 描述</Label><Input id="a-seo-desc" value={form.seoDescription || ""} maxLength={200} onChange={e => set("seoDescription", e.target.value)} placeholder="默认取摘要" /></div>
              <div className="space-y-1.5"><Label htmlFor="a-seo-kw">SEO 关键词</Label><Input id="a-seo-kw" value={form.seoKeywords || ""} maxLength={200} onChange={e => set("seoKeywords", e.target.value)} placeholder="逗号分隔，可选" /></div>
            </CardContent>
          </Card>
        </div>

        {/* 右：语言与设置 */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">语言与译文</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <Tabs value={form.language} onValueChange={v => set("language", v)}>
                <TabsList className="w-full">
                  {LANGS.map(l => {
                    const peer = peerLanguages.get(l.value);
                    const missing = form.translationGroup && !peer && l.value !== form.language;
                    return (
                      <TabsTrigger key={l.value} value={l.value} className="flex-1">
                        {l.label}
                        {missing && <Badge variant="secondary" className="ml-1">缺</Badge>}
                        {peer && l.value !== form.language && <Badge variant="outline" className="ml-1">{peer.status === "published" ? "已发布" : "草稿"}</Badge>}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
                {LANGS.map(l => (
                  <TabsContent key={l.value} value={l.value} className="text-xs text-muted-foreground">
                    {l.value === form.language
                      ? (form.translationGroup ? `当前编辑 ${l.label}，共享译文组 ${form.translationGroup}` : `当前编辑 ${l.label}（独立文章，未加入译文组）`)
                      : (peerLanguages.get(l.value) ? `同组 ${l.label} 已存在（${peerLanguages.get(l.value)!.status === "published" ? "已发布" : "草稿"}），保存后可切换编辑` : `同组暂无 ${l.label} 译文，保存本篇后可创建`)}
                  </TabsContent>
                ))}
              </Tabs>
              <div className="rounded-md border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
                译文组：{form.translationGroup ? <code className="rounded bg-background px-1 py-0.5">{form.translationGroup}</code> : <span className="text-muted-foreground">未设置（保存后自成一组）</span>}。同组文章各语言独立发布；未发布语言不进入匿名索引。
              </div>
            </CardContent>
          </Card>

          <Card className="bg-muted/20">
            <CardHeader className="pb-3"><CardTitle className="text-base text-muted-foreground">设置</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="space-y-1.5">
                <Label htmlFor="a-cat">分类</Label>
                <Select value={form.categoryId ? String(form.categoryId) : ""} onValueChange={v => set("categoryId", Number(v))}>
                  <SelectTrigger id="a-cat" aria-label="分类"><SelectValue placeholder="选择分类" /></SelectTrigger>
                  <SelectContent>
                    {flatCategories.map(c => <SelectItem key={c.id} value={String(c.id)}>{"　".repeat(c.depth) + c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {currentCategory && (
                  <p className="text-xs text-muted-foreground">分类限制：封面 ≤ {currentCategory.config?.maxCoverImages ?? "—"} 张 · 版本 ≤ {currentCategory.config?.maxVersions ?? "—"} 个</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a-weight">排序权重</Label>
                <Input id="a-weight" type="number" min={0} max={999} value={form.sortWeight ?? 0} onChange={e => set("sortWeight", Number(e.target.value) || 0)} />
              </div>
            </CardContent>
          </Card>

          <Card className="bg-muted/20">
            <CardHeader className="pb-3"><CardTitle className="text-base text-muted-foreground">版本</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between"><span className="text-muted-foreground">当前编辑</span><Badge variant="secondary">草稿</Badge></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">对外</span><Badge variant={status === "published" ? "default" : "outline"}>{status === "published" ? "已发布" : "未发布"}</Badge></div>
              <p className="text-xs text-muted-foreground">编辑已发布内容会另存为新草稿；发布后匿名访问更新为新版本。</p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 预览 Drawer（用真实渲染 HTML，M2 先展示序列化结果） */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>预览 — {form.title || "未命名"}</DialogTitle>
            <DialogDescription>与已发布内容一致的渲染输入（M3 会升级为授权预览链接）。</DialogDescription>
          </DialogHeader>
          <div className="prose prose-sm max-w-none border-t pt-4" dangerouslySetInnerHTML={{ __html: form.content || "<p class=\"text-muted-foreground\">（暂无正文）</p>" }} />
        </DialogContent>
      </Dialog>

      {/* 媒体选择器 */}
      <MediaPicker open={pickerOpen} onOpenChange={setPickerOpen} onPick={onPick} canWrite={canWrite} restoreFocus={pickerTarget === "content" ? () => editorRef.current?.focus() : undefined} />
    </div>
  );
}

function slugify(s: string) {
  return s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "untitled";
}
