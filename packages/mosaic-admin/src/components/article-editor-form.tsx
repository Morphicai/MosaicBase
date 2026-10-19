"use client";
import { useInterfaceText } from "@/components/providers";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, Globe2, ImagePlus, Languages, Loader2, Save, SendHorizonal, X } from "lucide-react";
import { MediaPicker } from "@/components/media-picker";
import type { MediaPick } from "@/lib/contracts";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { RichEditor, type RichEditorHandle } from "@/components/editor/rich-editor";
import type { ArticleDraft, ArticleInput, ContentWriteResult, CategoryRow, SiteLanguages } from "@/lib/contracts";

type Props = {
  mode: "create" | "edit";
  initial?: ArticleDraft;
  categories: CategoryRow[];
  groupPeers?: ArticleDraft[];
  /** 站点的默认语言与启用语言，来自站点配置而不是写死。 */
  languages: SiteLanguages;
  /** 进入页面时就显示的一条提示（例如刚创建完译文跳转过来）。 */
  initialNotice?: string;
  canWrite: boolean;
  canReadMedia: boolean;
  canUploadMedia: boolean;
};

const LANG_LABELS: Record<string, string> = { "zh-CN": "中文", "en-US": "English" };
const langLabel = (code: string) => LANG_LABELS[code] ?? code;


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

export function ArticleEditorForm({ mode, initial, categories, groupPeers = [], languages, initialNotice = "", canWrite, canReadMedia, canUploadMedia }: Props) {
  const text = useInterfaceText();
  const STATUS_LABEL: Record<string, string> = { published: text("admin.ui.published"), draft: text("admin.ui.draft"), archived: text("admin.ui.withdrawn") };
  const router = useRouter();
  const [confirmation, setConfirmation] = useState<{ message: string; run: () => void } | null>(null);
  const [form, setForm] = useState<ArticleInput>(mode === "edit" && initial ? toInput(initial) : { ...empty, language: languages.defaultLanguage });
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<ArticleDraft | null>(null);
  const compareTrigger = useRef<HTMLButtonElement>(null);
  const [unconfirmedCreate, setUnconfirmedCreate] = useState(false);
  const baseline = useRef({ editRevision: initial?.editRevision ?? 0, versionId: initial?.versionId ?? 0 });
  const commands = useRef(new Map<string, { intent: string; commandId: string }>());
  const uncertain = useRef(false);
  const [currentStatus, setCurrentStatus] = useState(initial?.status || "draft");
  const [notice, setNotice] = useState(initialNotice);
  const [creatingLanguage, setCreatingLanguage] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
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
  const status = currentStatus;
  const busy = saving || publishing || unpublishing || previewing || creatingLanguage !== null;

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

  function commandInput(kind: string, value: Record<string, unknown>) {
    const intent = JSON.stringify(value);
    let command = commands.current.get(kind);
    if (!command || command.intent !== intent) { command = { intent, commandId: crypto.randomUUID() }; commands.current.set(kind, command); }
    return { ...value, commandId: command.commandId };
  }

  function accept(result: ContentWriteResult) {
    if (!result.available) { setError(text("admin.content.resultremoved")); return false; }
    baseline.current = { editRevision: result.editRevision, versionId: result.versionId || 0 };
    createdId.current = String(result.id); setCurrentStatus(result.status); setConflict(false);
    setForm(value => ({ ...value, language: result.language, translationGroup: result.translationGroup }));
    return true;
  }

  async function callApi(method: "create" | "update" | "publish" | "archive", input?: ArticleInput) {
    setError(""); setNotice("");
    const url = method === "create" ? "/api/articles" : `/api/articles/${currentId()}`;
    const action = method === "publish" ? "/publish" : method === "archive" ? "/archive" : "";
    const value = method === "create" ? { ...input } : { ...(method === "update" ? input : {}), expectedRevision: baseline.current.editRevision, ...(method === "publish" ? { versionId: baseline.current.versionId } : {}) };
    const result = await request(url + action, { method: method === "update" ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(commandInput(method, value)) });
    if (method === "create") setUnconfirmedCreate(!result && uncertain.current);
    return result && accept(result) ? result as ContentWriteResult : null;
  }

  async function request(url: string, options: RequestInit) {
    try {
      uncertain.current = false;
      const response = await fetch(url, { ...options, signal: options.signal ?? AbortSignal.timeout(15000) });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || typeof data !== "object") {
        uncertain.current = response.status >= 500;
        const reason = data?.failureCode || data?.message;
        if (response.status === 409 && ["CONTENT_REVISION_CONFLICT", "CONTENT_VERSION_CONFLICT"].includes(reason)) { setConflict(true); setError(text("admin.content.conflict")); }
        else if (["ARTICLE_SLUG_ALREADY_EXISTS", "CONTENT_IDENTITY_CONFLICT"].includes(reason)) setError(text("admin.content.slugconflict"));
        else setError(data?.message || text("admin.ui.operationfailed"));
        return null;
      }
      return data;
    } catch {
      uncertain.current = true;
      setError(text("admin.ui.operationfailed"));
      return null;
    }
  }

  async function saveDraft() {
    if (!canWrite || busy) return;
    if (currentId() && !dirty) { setNotice(text("admin.ui.saved")); return; }
    setSaving(true);
    const payload: ArticleInput = { ...form, slug: form.slug || slugify(form.title) };
    const creating = !currentId();
    const data = await callApi(creating ? "create" : "update", payload);
    setSaving(false);
    if (!data) return;
    if (creating && data.id) createdId.current = String(data.id);
    setDirty(false);
    setNotice(creating ? text("admin.ui.draftcreated") : text("admin.ui.saved"));
    if (creating && data.id) router.replace(`/articles/editor/${data.id}`);
    else startRefresh(() => router.refresh());
  }

  async function publish() {
    if (!canWrite || busy) return;
    setPublishing(true);
    const creating = !currentId();
    if (creating || dirty) {
      const saved = await callApi(creating ? "create" : "update", { ...form, slug: form.slug || slugify(form.title) });
      if (!saved) { setPublishing(false); return; }
      setDirty(false);
    }
    const data = await callApi("publish");
    setPublishing(false);
    if (!data) return;
    setDirty(false); setNotice(text("admin.ui.published"));
    if (creating) router.replace(`/articles/editor/${currentId()}`);
    else startRefresh(() => router.refresh());
  }

  /** 撤下：从网站、语言切换和索引里拿掉这一种语言的版本；内容保留为已撤下状态，可再次发布。 */
  async function archiveVersion() {
    const targetId = currentId();
    if (!canWrite || !targetId || busy) return;
    setUnpublishing(true);
    const data = await callApi("archive");
    setUnpublishing(false);
    if (!data) return;
    setNotice(text("admin.ui.withdrawn"));
    startRefresh(() => router.refresh());
  }

  function unpublish() {
    setConfirmation({ message: text("admin.ui.withdrawversionvisitorswillnolongerbe", { value: langLabel(form.language) }), run: () => { void archiveVersion(); } });
  }

  const peerLanguages = useMemo(() => {
    const map = new Map<string, ArticleDraft>();
    for (const p of groupPeers) if (p.id !== id) map.set(p.language, p); // 同组里排除自己，剩下的才是「译文」
    return map;
  }, [groupPeers, id]);

  /** 面板里要显示的语言：站点启用的语言，加上本篇自己的语言（即使它后来被停用，也不能让它从面板里消失）。 */
  const panelLanguages = useMemo(
    () => Array.from(new Set([form.language, ...languages.enabledLanguages])),
    [form.language, languages.enabledLanguages],
  );

  async function createTranslation(language: string) {
    const sourceId = currentId();
    if (!sourceId) return;
    setCreatingLanguage(language); setError(""); setNotice("");
    const data = await request(`/api/articles/${sourceId}/translations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(commandInput("translation:" + language, { language, sourceVersionId: baseline.current.versionId })) });
    if (!data?.id || !data.available) { if (data?.available === false) setError(text("admin.content.resultremoved")); setCreatingLanguage(null); return; }
    // 新译文在另一篇文章里，跳过去继续编辑；提示通过参数带过去，页面重新加载后不会丢。
    setDirty(false);
    router.push(`/articles/editor/${data.id}?translation=created`);
  }

  /** 跳到另一种语言的译文前，若有没保存的修改，先让编辑者确认。 */
  function confirmLeave(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!dirty) return;
    event.preventDefault();
    const target = new URL(event.currentTarget.href);
    setConfirmation({ message: text("admin.ui.youhaveunsavedchangesleavethispage"), run: () => { setDirty(false); router.push(target.pathname + target.search); } });
  }

  function onPick(pick: MediaPick) {
    if (pickerTarget === "cover") {
      const limit = currentCategory?.config?.maxCoverImages ?? 3;
      if ((form.coverImages?.length ?? 0) >= limit) { setError(text("admin.ui.youcanuseuptocoverimages", {value: limit})); return; }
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
    const articleId = currentId();
    if (!articleId || busy || !canWrite) return;
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    setPreviewing(true); setError(""); setNotice("");
    try {
      if (dirty) {
        const saved = await callApi("update", form);
        if (!saved) { popup?.close(); return; }
        setDirty(false);
      }
      const data = await request("/api/preview-link", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ articleId: String(articleId), versionId: baseline.current.versionId }),
      });
      if (!data?.url) { popup?.close(); return; }
      if (popup) popup.location.replace(data.url);
      else setError(text("admin.content.allowpopup"));
      startRefresh(() => router.refresh());
    } finally { setPreviewing(false); }
  }

  return (
    <div className="space-y-6">
      {/* 顶部操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <h2 className="min-w-0 break-words text-2xl font-semibold tracking-tight">{mode === "create" ? text("admin.ui.newarticle") : form.title || text("admin.ui.editarticle")}</h2>
            <Badge variant={status === "published" ? "default" : status === "draft" ? "secondary" : "outline"}>{status === "published" ? text("admin.ui.published") : status === "draft" ? text("admin.ui.draft") : status}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">{mode === "create" ? text("admin.ui.createanarticleintheselectedlanguage") : text("admin.ui.saveyourchangesasadraftpublic")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setPreviewOpen(true)}><Eye className="size-4" />{text("admin.ui.preview")}</Button>
          {mode === "edit" && initial?.slug && (
            <Button variant="outline" size="sm" onClick={openPreviewLink} disabled={busy || !canWrite}>{previewing ? <Loader2 className="size-4 animate-spin" /> : <Globe2 className="size-4" />}{text("admin.ui.authorizedpreview")}</Button>
          )}
          <Button variant="outline" size="sm" onClick={saveDraft} disabled={busy || !canWrite}><Save className="size-4" />{saving ? text("admin.ui.saving") : text("admin.ui.savedraft")}</Button>
          <Button size="sm" onClick={publish} disabled={busy || !canWrite}><SendHorizonal className="size-4" />{publishing ? text("admin.ui.publishing") : text("admin.ui.publish")}</Button>
          {status === "published" && currentId() && <Button variant="outline" size="sm" onClick={unpublish} disabled={busy || !canWrite}>{unpublishing ? text("admin.ui.withdrawing") : text("admin.ui.withdraw")}</Button>}
        </div>
      </div>

      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
      {unconfirmedCreate && <Alert><AlertDescription>{text("admin.content.createunconfirmed")}</AlertDescription></Alert>}
      {conflict && currentId() && <Button ref={compareTrigger} variant="outline" disabled={busy} onClick={async () => { const value = await request(`/api/articles/${currentId()}`, { method: "GET" }); if (value) setLatest(value); }}>{text("admin.content.comparelatest")}</Button>}
      <Dialog open={latest !== null} onOpenChange={open => { if (!open) setLatest(null); }}>
        <DialogContent className="max-h-[85vh] w-[min(92vw,48rem)] overflow-y-auto" onCloseAutoFocus={event => { event.preventDefault(); (compareTrigger.current ?? document.getElementById("a-title"))?.focus(); }}>
          <DialogHeader><DialogTitle>{text("admin.content.comparetitle")}</DialogTitle><DialogDescription>{text("admin.content.comparehint")}</DialogDescription></DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2"><Label htmlFor="local-content">{text("admin.content.yourinput")}</Label><p className="break-words text-sm font-medium">{form.title}</p><Textarea id="local-content" className="h-64 resize-y field-sizing-fixed font-mono text-xs" readOnly value={form.content} /></div>
            <div className="min-w-0 space-y-2"><Label htmlFor="server-content">{text("admin.content.serverinput")}</Label><p className="break-words text-sm font-medium">{latest?.title}</p><Textarea id="server-content" className="h-64 resize-y field-sizing-fixed font-mono text-xs" readOnly value={latest?.content || ""} /></div>
          </div>
          <p className="text-sm text-muted-foreground">{text("admin.content.revision", { value: latest?.editRevision })}</p>
          <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => setLatest(null)}>{text("admin.content.keepinput")}</Button><Button onClick={() => { if (!latest) return; setForm(toInput(latest)); baseline.current = { editRevision: latest.editRevision, versionId: latest.versionId }; setCurrentStatus(latest.status); setDirty(false); setError(""); setConflict(false); commands.current.clear(); setLatest(null); }}>{text("admin.content.adoptserver")}</Button></div>
        </DialogContent>
      </Dialog>
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}

      <fieldset disabled={busy || unconfirmedCreate || !canWrite} className="grid min-w-0 gap-6 lg:grid-cols-3">
        {/* 左：内容 */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="a-title">{text("admin.ui.title")}</Label>
                <Input id="a-title" value={form.title} maxLength={200} onChange={e => set("title", e.target.value)} placeholder={text("admin.ui.articletitle")} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="a-summary">{text("admin.ui.summary")}</Label>
                <Textarea id="a-summary" rows={3} value={form.summary} onChange={e => set("summary", e.target.value)} placeholder={text("admin.ui.optionalusedinlistsandasthe")} />
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>{text("admin.ui.body")}</Label>
                  <div className="flex items-center gap-1">
                    <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={() => { setPickerTarget("content"); setPickerOpen(true); }} disabled={!canWrite || !canReadMedia}><ImagePlus className="size-3.5" />{text("admin.ui.insertimage")}</Button>
                    <Button type="button" size="sm" variant="ghost" className="gap-1.5 text-muted-foreground" onClick={() => setPreviewOpen(true)}><Eye className="size-3.5" />{text("admin.ui.renderedpreview")}</Button>
                  </div>
                </div>
                <RichEditor ref={editorRef} value={form.content} onChange={html => set("content", html)} readOnly={!canWrite || busy || unconfirmedCreate} placeholder={text("admin.ui.writeyourarticle")} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">{text("admin.ui.coverandseo")}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>{text("admin.ui.coverimages")}</Label>
                  <span className="text-xs text-muted-foreground">{(form.coverImages?.length ?? 0)} / {currentCategory?.config?.maxCoverImages ?? "—"} {text("admin.ui.images")}</span>
                </div>
                <Button variant="ghost" type="button" onClick={() => { setPickerTarget("cover"); setPickerOpen(true); }} disabled={!canWrite || !canReadMedia} className="flex h-auto w-full items-center justify-start gap-3 whitespace-normal rounded-md border border-dashed bg-muted/20 px-4 py-3 text-left text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-50">
                  <ImagePlus className="size-4 shrink-0" />
                  <span>{text("admin.ui.chooseoruploadcoverimagesfromthe")}</span>
                </Button>
                {(form.coverImages?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {form.coverImages!.map((src, i) => (
                      <div key={i} className="relative">
                        <img src={src} alt={text("admin.ui.cover", {value: i + 1})} className="h-20 w-32 rounded-md border object-cover" />
                        <Button variant="ghost" type="button" aria-label={text("admin.ui.removecover")} onClick={() => set("coverImages", form.coverImages!.filter((_, x) => x !== i))} className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-destructive p-0.5 text-destructive-foreground"><X className="size-3" /></Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5"><Label htmlFor="a-seo-title">{text("admin.ui.seotitle")}</Label><Input id="a-seo-title" value={form.seoTitle || ""} maxLength={100} onChange={e => set("seoTitle", e.target.value)} placeholder={text("admin.ui.defaultstothearticletitle")} /></div>
                <div className="space-y-1.5"><Label htmlFor="a-slug">Slug</Label><Input id="a-slug" value={form.slug} maxLength={200} onChange={e => set("slug", e.target.value)} placeholder={text("admin.ui.generatedfromthetitlebydefault")} /></div>
              </div>
              <div className="space-y-1.5"><Label htmlFor="a-seo-desc">{text("admin.ui.seodescription")}</Label><Input id="a-seo-desc" value={form.seoDescription || ""} maxLength={200} onChange={e => set("seoDescription", e.target.value)} placeholder={text("admin.ui.defaultstothesummary")} /></div>
              <div className="space-y-1.5"><Label htmlFor="a-seo-kw">{text("admin.ui.seokeywords")}</Label><Input id="a-seo-kw" value={form.seoKeywords || ""} maxLength={200} onChange={e => set("seoKeywords", e.target.value)} placeholder={text("admin.ui.optionalseparatedbycommas")} /></div>
            </CardContent>
          </Card>
        </div>

        {/* 右：语言与设置 */}
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Languages className="size-4" />{text("admin.ui.languageandtranslations")}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {mode === "create" && !currentId() ? (
                <div className="space-y-1.5">
                  <Label htmlFor="a-lang">{text("admin.ui.articlelanguage")}</Label>
                  <Select value={form.language} onValueChange={v => set("language", v)}>
                    <SelectTrigger id="a-lang" aria-label={text("admin.ui.articlelanguage")}><SelectValue /></SelectTrigger>
                    <SelectContent>{languages.enabledLanguages.map(code => <SelectItem key={code} value={code}>{langLabel(code)}{code === languages.defaultLanguage ? text("admin.ui.default") : ""}</SelectItem>)}</SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{text("admin.ui.thelanguagecannotbechangedaftercreation")}</p>
                </div>
              ) : (
                <ul className="divide-y rounded-md border text-sm" aria-label={text("admin.ui.translationstatusbylanguage")}>
                  {panelLanguages.map(code => {
                    const isCurrent = code === form.language;
                    const peer = peerLanguages.get(code);
                    return (
                      <li key={code} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="font-medium">{langLabel(code)}</span>
                          {code === languages.defaultLanguage && <span className="text-[11px] text-muted-foreground">{text("admin.ui.default2")}</span>}
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {isCurrent ? (
                            <Badge variant="default">{text("admin.ui.current")}{STATUS_LABEL[status] || status}</Badge>
                          ) : peer ? (
                            <>
                              <Badge variant={peer.status === "published" ? "default" : "secondary"}>{STATUS_LABEL[peer.status] || peer.status}</Badge>
                              <Button asChild size="sm" variant="outline" className="h-7"><Link href={`/articles/editor/${peer.id}`} onClick={confirmLeave}>{text("admin.ui.edit")}</Link></Button>
                            </>
                          ) : (
                            <>
                              <Badge variant="outline" className="border-dashed text-muted-foreground">{text("admin.ui.missing")}</Badge>
                              <Button size="sm" variant="outline" className="h-7" disabled={!canWrite || dirty || creatingLanguage !== null}
                                title={dirty ? text("admin.ui.savechangesfirstsothetranslationstarts") : undefined}
                                onClick={() => createTranslation(code)}>
                                {creatingLanguage === code ? <Loader2 className="size-3.5 animate-spin" /> : null}{text("admin.ui.createtranslation")}</Button>
                            </>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                {text("admin.ui.eachlanguageiseditedandpublishedseparately")}</p>
            </CardContent>
          </Card>

          <Card className="bg-muted/20">
            <CardHeader><CardTitle className="text-base text-muted-foreground">{text("admin.ui.settings")}</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="space-y-1.5">
                <Label htmlFor="a-cat">{text("admin.ui.categories")}</Label>
                <Select value={form.categoryId ? String(form.categoryId) : ""} onValueChange={v => set("categoryId", Number(v))}>
                  <SelectTrigger id="a-cat" aria-label={text("admin.ui.categories")}><SelectValue placeholder={text("admin.ui.choosecategory")} /></SelectTrigger>
                  <SelectContent>
                    {flatCategories.map(c => <SelectItem key={c.id} value={String(c.id)}>{"　".repeat(c.depth) + c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {currentCategory && (
                  <p className="text-xs text-muted-foreground">{text("admin.ui.categorylimitscovers")}{currentCategory.config?.maxCoverImages ?? "—"} {text("admin.ui.imagesversions")}{currentCategory.config?.maxVersions ?? "—"} {text("admin.ui.versions")}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="a-weight">{text("admin.ui.sortweight")}</Label>
                <Input id="a-weight" type="number" min={0} max={999} value={form.sortWeight ?? 0} onChange={e => set("sortWeight", Number(e.target.value) || 0)} />
              </div>
            </CardContent>
          </Card>

          <Card className="bg-muted/20">
            <CardHeader><CardTitle className="text-base text-muted-foreground">{text("admin.ui.versions2")}</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between"><span className="text-muted-foreground">{text("admin.ui.currentdraft")}</span><Badge variant="secondary">{text("admin.ui.draft")}</Badge></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">{text("admin.ui.public")}</span><Badge variant={status === "published" ? "default" : "outline"}>{status === "published" ? text("admin.ui.published") : text("admin.ui.unpublished")}</Badge></div>
              <p className="text-xs text-muted-foreground">{text("admin.ui.editingpublishedcontentcreatesanewdraft")}</p>
            </CardContent>
          </Card>
        </div>
      </fieldset>

      {/* 预览 Drawer（用真实渲染 HTML，M2 先展示序列化结果） */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{text("admin.ui.preview2")}{form.title || text("admin.ui.untitled")}</DialogTitle>
            <DialogDescription>{text("admin.ui.previewusesthesamearticlerendereras")}</DialogDescription>
          </DialogHeader>
          <div className="prose prose-sm max-w-none border-t pt-4" dangerouslySetInnerHTML={{ __html: form.content || text("admin.ui.nocontentyet") }} />
        </DialogContent>
      </Dialog>

      {/* 媒体选择器 */}
      <MediaPicker purpose="article-image" open={pickerOpen} onOpenChange={setPickerOpen} onPick={onPick} canWrite={canWrite && canUploadMedia} restoreFocus={pickerTarget === "content" ? () => editorRef.current?.focus() : undefined} />
      <AlertDialog open={!!confirmation} onOpenChange={open => !open && setConfirmation(null)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{text("admin.ui.actions")}</AlertDialogTitle><AlertDialogDescription>{confirmation?.message}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{text("admin.ui.cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => { confirmation?.run(); setConfirmation(null); }}>{text("admin.common.continue")}</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function slugify(s: string) {
  return s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "untitled";
}
