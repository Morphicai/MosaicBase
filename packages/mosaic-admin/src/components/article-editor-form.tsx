"use client";
import { ContentFieldOrder, ContentGallery, moveContentItem } from "../../../content-ui/src";
import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { LanguagePicker, languageName } from "@/components/language-picker";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Braces, Eye, Globe2, ImagePlus, Languages, Loader2, Save, SendHorizonal } from "lucide-react";
import { SystemContentValues } from "@/components/system-content-values";
import type { EditableExtensionValue, ExtensionInput, SystemContentFields } from "@/lib/content-models-contract";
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
import { ArticleDraftPreview } from "@/components/article-draft-preview";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { type RichEditorHandle } from "@/components/editor/rich-editor";
import { RichContentReference } from "@/components/editor/rich-content-reference";
import { MetadataPicker } from "@/components/editor/metadata-picker";
import { MetadataIconButton } from "@/components/editor/metadata-reference-actions";
import { ContentReferenceField, ContentTextInput } from "@/components/content-reference-field";
import type { ContentReferenceField as ReferenceSchema, ContentReferenceValue } from "@mosaic-base/site-contract";
import { changeMetadataReference } from "@/lib/content-references";
import type { ArticleDraft, ArticleInput, ContentWriteResult, CategoryRow, SiteLanguages } from "@/lib/contracts";
import { EntityIcon } from "@/components/ui/entity-icon";

type Props = {
  mode: "create" | "edit";
  initial?: ArticleDraft;
  categories: CategoryRow[];
  promotions?: Array<{ key: string }>;
  groupPeers?: ArticleDraft[];
  /** 站点的默认语言与启用语言，来自站点配置而不是写死。 */
  languages: SiteLanguages;
  extensionSchema?: SystemContentFields;
  /** 进入页面时就显示的一条提示（例如刚创建完译文跳转过来）。 */
  initialNotice?: string;
  canWrite: boolean;
  canReadMedia: boolean;
  canUploadMedia: boolean;
};

const empty: ArticleInput = {
  title: "", summary: "", content: "", coverImages: [], slug: "",
  categoryId: 0, language: "zh-CN", translationGroup: "", seoTitle: "", seoDescription: "", seoKeywords: "", sortWeight: 0, scheduledAt: null,
};

function toInput(d: ArticleDraft): ArticleInput {
  return {
    promotionKey: d.promotionKey,
    title: d.title, summary: d.summary || "", content: d.content || "", coverImages: d.coverImages || [],
    slug: d.slug || "", categoryId: d.categoryId || 0, language: d.language || "zh-CN",
    translationGroup: d.translationGroup || "", seoTitle: d.seoTitle || "", seoDescription: d.seoDescription || "",
    seoKeywords: d.seoKeywords || "", sortWeight: d.sortWeight ?? 0, scheduledAt: d.scheduledAt ?? null, metadataReferences: d.metadataReferences,
  };
}

export function ArticleEditorForm({ mode, initial, categories, promotions, groupPeers = [], languages, extensionSchema, initialNotice = "", canWrite, canReadMedia, canUploadMedia }: Props) {
  const text = useInterfaceText();
  const interfaceLocale = useInterfaceLocale();
  const langLabel = (code: string) => languageName(code, interfaceLocale);
  const STATUS_LABEL: Record<string, string> = { published: text("admin.ui.published"), draft: text("admin.ui.draft"), archived: text("admin.ui.withdrawn") };
  const router = useRouter();
  const [confirmation, setConfirmation] = useState<{ message: string; run: () => void } | null>(null);
  const [form, setForm] = useState<ArticleInput>(mode === "edit" && initial ? toInput(initial) : { ...empty, language: languages.defaultLanguage });
  const [extensionValues, setExtensionValues] = useState<Record<string, EditableExtensionValue | null>>(initial?.extensions ?? {});
  const extensionChanges = useRef<ExtensionInput>({});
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
  const [translationLanguage, setTranslationLanguage] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [coverReferencePicker, setCoverReferencePicker] = useState(false);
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
  const readOnly = !canWrite || busy || unconfirmedCreate;
  const target = (path: string, field: ReferenceSchema) => ({ path, field, locale: form.language, languages: languages.enabledLanguages });
  const references = form.metadataReferences;
  const coverImages = form.coverImages ?? [];
  const coverLimit = currentCategory?.config?.maxCoverImages ?? 3;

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
  function setReference(path: string, value?: ContentReferenceValue) {
    setForm(current => ({ ...current, metadataReferences: changeMetadataReference(current.metadataReferences, path, value) }));
    setDirty(true);
  }
  function stringField(path: "title" | "summary" | "seoTitle" | "seoDescription" | "seoKeywords",
    options: { id: string; placeholder?: string; maxLength?: number; rows?: number }) {
    return <ContentTextInput target={target(path, { type: "text", required: path === "title", maxLength: options.maxLength })}
      disabled={readOnly} reference={references?.[path]} onReferenceChange={next => setReference(path, next)}
      value={form[path] ?? ""} onChange={value => set(path, value)}
      id={options.id} placeholder={options.placeholder} rows={options.rows} />;
  }
  function moveCover(index: number, direction: -1 | 1) {
    setForm(current => {
      const metadataReferences = { ...current.metadataReferences };
      const source = `coverImages.${index}`;
      const destination = `coverImages.${index + direction}`;
      const original = metadataReferences[source];
      const next = metadataReferences[destination];
      if (next) metadataReferences[source] = next;
      else delete metadataReferences[source];
      if (original) metadataReferences[destination] = original;
      else delete metadataReferences[destination];
      return { ...current, coverImages: moveContentItem(current.coverImages ?? [], index, direction), metadataReferences };
    });
    setDirty(true);
  }

  function removeCover(index: number) {
    setForm(current => {
      const metadataReferences = current.metadataReferences && { ...current.metadataReferences };
      if (metadataReferences) for (let position = index; position < coverImages.length; position++) {
        const next = metadataReferences[`coverImages.${position + 1}`];
        if (next) metadataReferences[`coverImages.${position}`] = next;
        else delete metadataReferences[`coverImages.${position}`];
      }
      return { ...current, coverImages: coverImages.filter((_, position) => position !== index), metadataReferences };
    });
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
    const references = input?.metadataReferences;
    // Preserve the per-image edits for undo. Only one cover source is effective in the saved draft.
    const draft = input && references?.coverImages ? {
      ...input,
      coverImages: input.coverImages?.filter(Boolean),
      metadataReferences: Object.fromEntries(Object.entries(references).filter(([path]) => !path.startsWith("coverImages."))),
    } : input;
    const value = method === "create" ? { ...draft } : { ...(method === "update" ? draft : {}), expectedRevision: baseline.current.editRevision, ...(method === "publish" ? { versionId: baseline.current.versionId } : {}) };
    if (input) Object.assign(value, extensionChanges.current);
    const result = await request(url + action, { method: method === "update" ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(commandInput(method, value)) });
    if (method === "create") setUnconfirmedCreate(!result && uncertain.current);
    if (!result || !accept(result)) return null;
    if (input) extensionChanges.current = {};
    return result as ContentWriteResult;
  }

  function setExtension(key: string, value: EditableExtensionValue | null) {
    setExtensionValues(values => ({ ...values, [key]: value }));
    extensionChanges.current = {
      expectedDefinitionRevision: extensionChanges.current.expectedDefinitionRevision ?? extensionSchema?.definitionRevision,
      extensions: { ...extensionChanges.current.extensions, [key]: value },
    };
    setDirty(true);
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
    const payload: ArticleInput = { ...form, slug: form.slug || (references?.title && !form.title.trim() ? "" : slugify(form.title)) };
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
    if (!form.slug?.trim() && references?.title && !form.title.trim()) { setError(text("admin.content.reference.slug")); return; }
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

  /** 译文面板同时提供启用语言和已存在的历史译文。 */
  const panelLanguages = useMemo(
    () => Array.from(new Set([form.language, ...languages.enabledLanguages, ...peerLanguages.keys()])),
    [form.language, languages.enabledLanguages, peerLanguages],
  );
  const selectedTranslation = translationLanguage && panelLanguages.includes(translationLanguage) ? translationLanguage : form.language;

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
      if (!data?.url) {
        popup?.close();
        if (data?.reason === "previewNotConfigured") setError(text("admin.content.previewnotconfigured"));
        return;
      }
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
          <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => setLatest(null)}>{text("admin.content.keepinput")}</Button><Button onClick={() => {
            if (!latest) return;
            setForm(toInput(latest)); setExtensionValues(latest.extensions ?? {}); extensionChanges.current = {};
            baseline.current = { editRevision: latest.editRevision, versionId: latest.versionId };
            setCurrentStatus(latest.status); setDirty(false); setError(""); setConflict(false); commands.current.clear(); setLatest(null);
            startRefresh(() => router.refresh());
          }}>{text("admin.content.adoptserver")}</Button></div>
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
                {stringField("title", { id: "a-title", placeholder: text("admin.ui.articletitle"), maxLength: 200 })}
              </div>
              <div className="space-y-2">
                <Label htmlFor="a-summary">{text("admin.ui.summary")}</Label>
                {stringField("summary", { id: "a-summary", placeholder: text("admin.ui.optionalusedinlistsandasthe"), rows: 3 })}
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>{text("admin.ui.body")}</Label>
                  <div className="flex items-center gap-1">
                    {!references?.content && <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={() => { setPickerTarget("content"); setPickerOpen(true); }} disabled={!canWrite || !canReadMedia}><ImagePlus className="size-3.5" />{text("admin.ui.insertimage")}</Button>}
                    <Button type="button" size="sm" variant="ghost" className="gap-1.5 text-muted-foreground" onClick={() => setPreviewOpen(true)}><Eye className="size-3.5" />{text("admin.ui.renderedpreview")}</Button>
                  </div>
                </div>
                <RichContentReference editorRef={editorRef} value={form.content} onChange={html => set("content", html)} disabled={readOnly}
                  target={target("content", { type: "richText", required: true, maxLength: 1024 * 1024 })} reference={references?.content}
                  onReferenceChange={next => setReference("content", next)} placeholder={text("admin.ui.writeyourarticle")} />
              </div>
            </CardContent>
          </Card>

          {extensionSchema && <SystemContentValues fields={extensionSchema.fields} values={extensionValues}
            language={form.language} languages={languages.enabledLanguages}
            disabled={readOnly} onChange={setExtension} />}

          <Card>
            <CardHeader><CardTitle className="text-base">{text("admin.ui.coverandseo")}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>{text("admin.ui.coverimages")}</Label>
                  <span className="text-xs text-muted-foreground">{(form.coverImages?.length ?? 0)} / {currentCategory?.config?.maxCoverImages ?? "—"} {text("admin.ui.images")}</span>
                </div>
                <ContentReferenceField target={target("coverImages", { type: "list", items: { type: "image" }, maxItems: coverLimit })}
                  reference={references?.coverImages} onReferenceChange={next => setReference("coverImages", next)} disabled={readOnly}
                  menuActions={close => <MetadataIconButton label={text("admin.content.reference.cover")}
                    disabled={coverImages.length >= coverLimit} onClick={() => { close(); setCoverReferencePicker(true); }}><Braces /></MetadataIconButton>}>
                  <div className="space-y-2">
                    <Button variant="ghost" type="button" onClick={() => { setPickerTarget("cover"); setPickerOpen(true); }} disabled={!canReadMedia || coverImages.length >= coverLimit} className="flex h-auto w-full items-center justify-start gap-3 whitespace-normal rounded-md border border-dashed bg-muted/20 px-4 py-3 text-left text-sm text-muted-foreground">
                      <ImagePlus className="size-4 shrink-0" />{text("admin.ui.chooseoruploadcoverimagesfromthe")}
                    </Button>
                    <ContentGallery items={coverImages} itemKey={(_, index) => index} render={(src, index) => {
                      const path = `coverImages.${index}`;
                      return <>
                        <ContentReferenceField target={target(path, { type: "image" })} reference={references?.[path]} disabled={readOnly}
                          onReferenceChange={next => { if (!next && !src) removeCover(index); else setReference(path, next); }}>
                          {src && <img src={src} alt={text("admin.ui.cover", { value: index + 1 })} className="h-20 w-32 rounded-md border object-cover" />}
                        </ContentReferenceField>
                        {!readOnly && <ContentFieldOrder index={index} length={coverImages.length}
                          labels={{ up: text("admin.content.builder.up"), down: text("admin.content.builder.down"), remove: text("admin.ui.removecover") }}
                          onMove={direction => moveCover(index, direction)} onRemove={() => removeCover(index)} />}
                      </>;
                    }} />
                  </div>
                </ContentReferenceField>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5"><Label htmlFor="a-seo-title">{text("admin.ui.seotitle")}</Label>{stringField("seoTitle", { id: "a-seo-title", placeholder: text("admin.ui.defaultstothearticletitle"), maxLength: 200 })}</div>
                <div className="space-y-1.5"><Label htmlFor="a-slug">Slug</Label><Input id="a-slug" value={form.slug} maxLength={200} onChange={e => set("slug", e.target.value)} placeholder={text("admin.ui.generatedfromthetitlebydefault")} /></div>
              </div>
              <div className="space-y-1.5"><Label htmlFor="a-seo-desc">{text("admin.ui.seodescription")}</Label>{stringField("seoDescription", { id: "a-seo-desc", placeholder: text("admin.ui.defaultstothesummary"), maxLength: 200 })}</div>
              <div className="space-y-1.5"><Label htmlFor="a-seo-kw">{text("admin.ui.seokeywords")}</Label>{stringField("seoKeywords", { id: "a-seo-kw", placeholder: text("admin.ui.optionalseparatedbycommas"), maxLength: 500 })}</div>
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
                  <LanguagePicker id="a-lang" label={text("admin.ui.articlelanguage")} tags={languages.enabledLanguages} value={form.language}
                    defaultLanguage={languages.defaultLanguage} disabled={!canWrite || busy} onChange={v => set("language", v)} />
                  <p className="text-xs text-muted-foreground">{text("admin.ui.thelanguagecannotbechangedaftercreation")}</p>
                </div>
              ) : (<>
                <LanguagePicker label={text("admin.site.languagechoose")} tags={panelLanguages} value={selectedTranslation}
                  enabled={languages.enabledLanguages} defaultLanguage={languages.defaultLanguage} disabled={busy} onChange={setTranslationLanguage} />
                <ul className="divide-y rounded-md border text-sm" aria-label={text("admin.ui.translationstatusbylanguage")}>
                  {panelLanguages.filter(code => code === selectedTranslation).map(code => {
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
              </>)}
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
                    {flatCategories.map(c => (
                      <SelectItem key={c.id} value={String(c.id)} textValue={c.name}>
                        <span className="flex items-center gap-2" style={{ paddingInlineStart: c.depth * 12 }}>
                          <EntityIcon name={c.name} icon={c.icon} size="xs" />{c.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {promotions && <div className="space-y-1.5">
                <Label htmlFor="a-promotion">{interfaceLocale === "zh-CN" ? "推广说明" : "Promotion"}</Label>
                <Select value={form.promotionKey ?? "_none"} onValueChange={value => set("promotionKey", value === "_none" ? null : value)} disabled={!canWrite || busy}>
                  <SelectTrigger id="a-promotion"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_none">{interfaceLocale === "zh-CN" ? "无" : "None"}</SelectItem>
                    {promotions.map(({ key }) => <SelectItem key={key} value={key}>{key}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>}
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

      <ArticleDraftPreview open={previewOpen} onOpenChange={setPreviewOpen} draft={form} coverLimit={coverLimit} />

      {/* 媒体选择器 */}
      <MediaPicker purpose="article-image" open={pickerOpen} onOpenChange={setPickerOpen} onPick={onPick} canWrite={canWrite && canUploadMedia} restoreFocus={pickerTarget === "content" ? () => editorRef.current?.focus() : undefined} />
      {coverReferencePicker && <MetadataPicker open onOpenChange={setCoverReferencePicker} target={target(`coverImages.${coverImages.length}`, { type: "image" })}
        onPick={source => {
          setForm(current => ({ ...current, coverImages: [...coverImages, ""],
            metadataReferences: changeMetadataReference(current.metadataReferences, `coverImages.${coverImages.length}`, source) }));
          setDirty(true);
        }} />}
      <AlertDialog open={!!confirmation} onOpenChange={open => !open && setConfirmation(null)}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{text("admin.ui.actions")}</AlertDialogTitle><AlertDialogDescription>{confirmation?.message}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{text("admin.ui.cancel")}</AlertDialogCancel><AlertDialogAction onClick={() => { confirmation?.run(); setConfirmation(null); }}>{text("admin.common.continue")}</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function slugify(s: string) {
  return s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "untitled";
}
