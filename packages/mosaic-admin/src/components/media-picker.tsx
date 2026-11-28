"use client";
import { useInterfaceText } from "@/components/providers";
import { copyText } from "@/lib/clipboard";
import { useCallback, useEffect, useState, useTransition, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, Eye, Image as ImageIcon, Lock, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import type { MediaItem, MediaPage, MediaPick } from "@/lib/contracts";
import type { InterfaceKey } from "@/lib/interface-text";



function kindOf(mime: string) {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  return "other";
}

function fmtKB(bytes: number) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

/** 插图默认 alt：去掉扩展名，保留中文原名。 */
function altFromName(name: string) {
  return name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
}

type CopyState = "" | "path" | "link" | "fail";
function mediaUrl(item: MediaItem) { return item.accessType === "private" ? `/api/media/${encodeURIComponent(item.id)}/content` : item.url; }
const mediaStatusKeys: Record<MediaItem["status"], InterfaceKey> = { ready: "admin.media.statusready", pending: "admin.media.statuspending", deleting: "admin.media.statusdeleting", unbound: "admin.media.statusunbound" };
const storageAvailable = (item: MediaItem) => item.storageState === "enabled" || item.storageState === "draining";

/* ── 媒体缩略图（含 404 / 加载失败时退化到图标） ─────────────────── */
/**
 * 用缩略图或公开 URL 渲染 <img>；图片加载失败（403/404/格式不支持）时
 * 本地状态降级，改回图标占位。`loading="lazy"` 减少首屏带宽。
 */
function MediaThumb({ item, fallbackIcon, fallbackLabel, readable }: { item: MediaItem; fallbackIcon: ReactNode; fallbackLabel?: string; readable: boolean }) {
  const [failed, setFailed] = useState(false);
  const isImage = kindOf(item.mimeType) === "image";
  const src = item.accessType === "private" ? item.thumbnailContentUrl || mediaUrl(item) : item.thumbnailUrl || item.url;
  useEffect(() => setFailed(false), [item]);
  if (!readable || !isImage || !src || failed) {
    return (
      <div className="flex flex-col items-center gap-1 text-muted-foreground">
        {fallbackIcon}
        {fallbackLabel && <span className="text-[10px]">{fallbackLabel}</span>}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={item.fileName}
      loading="lazy"
      className="h-full w-full object-cover"
      onError={() => setFailed(true)}
    />
  );
}

/* ── 预览对话框 ──────────────────────────────────────────────────── */
function MediaPreview({ item, open, onOpenChange, onCopy, copied, restoreFocus }: { item: MediaItem; open: boolean; onOpenChange: (v: boolean) => void; onCopy: (kind: "path" | "link") => void; copied: CopyState; restoreFocus: () => void }) {
  const text = useInterfaceText();
  const [broken, setBroken] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const kind = kindOf(item.mimeType);
  useEffect(() => { if (open) { setBroken(false); setUnsupported(false); } }, [open, item.id]);
  const rows: [string, string][] = [
    [text("admin.ui.originalfilename"), item.originalName || text("admin.ui.legacyfileoriginalnameunavailable")],
    [text("admin.ui.path"), mediaUrl(item)],
    [text("admin.ui.typesize"), `${item.mimeType || "—"} · ${fmtKB(item.size)}`],
    [text("admin.ui.visibility"), item.accessType === "public" ? text("admin.ui.publicanyonecanaccess") : text("admin.ui.privateunavailableonpublicpages")],
    [text("admin.ui.uploadedby"), item.userAccount || "—"],
    [text("admin.media.connection"), item.storageName || "—"],
    [text("admin.media.status"), text(mediaStatusKeys[item.status])],
  ];
  return (
    <Dialog open={open} onOpenChange={v => { onOpenChange(v); if (v) setBroken(false); }}>
      <DialogContent className="max-h-[90vh] w-[min(92vw,48rem)] overflow-y-auto" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{item.fileName}</DialogTitle>
          <DialogDescription>{text("admin.ui.previewusesthesamepublicaddressas")}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-40 items-center justify-center rounded-md border bg-muted/30 p-2">
          {broken ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              {unsupported ? text("admin.media.unsupportedcodec") : text("admin.media.loadfailed")}
            </p>
          ) : kind === "image" ? (
            <img src={mediaUrl(item)} alt={item.fileName} className="max-h-[60vh] max-w-full object-contain" onError={() => setBroken(true)} />
          ) : kind === "video" ? (
            <video src={mediaUrl(item)} controls className="max-h-[60vh] max-w-full" onError={event => { setUnsupported([3, 4].includes(event.currentTarget.error?.code || 0)); setBroken(true); }} />
          ) : kind === "audio" ? (
            <audio src={mediaUrl(item)} controls className="w-full" onError={event => { setUnsupported([3, 4].includes(event.currentTarget.error?.code || 0)); setBroken(true); }} />
          ) : (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">{text("admin.ui.thisformathasnoinlinepreviewopen")}</p>
          )}
        </div>
        {broken && <Button variant="outline" onClick={() => setBroken(false)}>{text("admin.media.retry")}</Button>}
        {copied && <p role="status" className="text-sm">{copied === "path" ? text("admin.ui.pathcopied") : copied === "link" ? text("admin.ui.urlcopied") : text("admin.ui.couldnotcopy")}</p>}
        <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-all">{v}</dd></div>))}
        </dl>
        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => onCopy("path")}><Copy className="size-3.5" />{text("admin.ui.copypath")}</Button>
            <Button size="sm" variant="outline" onClick={() => onCopy("link")}><Copy className="size-3.5" />{text("admin.ui.copyfullurl")}</Button>
          </div>
          <Button size="sm" variant="outline" asChild><a href={mediaUrl(item)} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" />{text("admin.ui.openinnewwindow")}</a></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── 媒体网格卡片（复制 / 预览 / 打开 / 删除拦截） ───────────────── */
export function MediaCard({ item, canWrite, currentAdminId, onDeleted }: { item: MediaItem; canWrite: boolean; currentAdminId: string; onDeleted?: () => void }) {
  const text = useInterfaceText();
  const TYPE_LABEL: Record<string, string> = { image: text("admin.ui.image"), video: text("admin.ui.video"), audio: text("admin.ui.audio"), pdf: "PDF", other: text("admin.ui.file") };
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<CopyState>("");
  const [pendingNotice, setPendingNotice] = useState(false);
  const ownFile = item.ownerKind === "admin" && item.userId === currentAdminId;
  const readable = item.status === "ready" && storageAvailable(item) && (item.accessType === "public" || ownFile);
  const canDelete = canWrite && ownFile && item.status === "ready" && storageAvailable(item);
  const [refreshing, start] = useTransition();
  const [deleting, setDeleting] = useState(false);
  const pending = refreshing || deleting;
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy(kind: "path" | "link") {
    const value = kind === "path" ? mediaUrl(item) : new URL(mediaUrl(item), window.location.origin).toString();
    setCopied((await copyText(value)) ? kind : "fail");
  }

  async function remove() {
    if (pending) return;
    setDeleting(true); setError("");
    try {
      const response = await fetch(`/api/media/${item.id}`, { method: "DELETE", signal: AbortSignal.timeout(15000) });
      if (!response.ok) { setError(text(response.status === 409 ? "admin.media.inuse" : "admin.media.deletefailed")); return; }
      const result = await response.json();
      if (!result.deleted) setPendingNotice(true);
      setConfirmOpen(false); onDeleted?.(); start(() => router.refresh());
    } catch { setError(text("admin.media.deletefailed")); }
    finally { setDeleting(false); }
  }

  const iconBtn = "size-7";
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Button variant="ghost" type="button" disabled={!readable} onClick={event => { previewTrigger.current = event.currentTarget; setPreviewOpen(true); }} aria-label={text("admin.ui.preview3", {value: item.fileName})}
        className="flex h-28 w-full p-0 items-center justify-center bg-muted/40 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
        <MediaThumb item={item} readable={readable} fallbackIcon={<ImageIcon className="size-6" />} fallbackLabel={item.status !== "ready" ? text(mediaStatusKeys[item.status]) : !storageAvailable(item) ? text("admin.media.storagedisabled") : TYPE_LABEL[kindOf(item.mimeType)]} />
      </Button>
      <CardContent className="space-y-2 p-3">
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 flex-1 truncate text-xs font-medium" title={item.fileName}>{item.fileName}</p>
          {item.accessType === "private" && <Lock className="size-3 shrink-0 text-amber-600 dark:text-amber-400" aria-label={text("admin.ui.private")} />}
        </div>
        <span className="block text-[11px] text-muted-foreground">{fmtKB(item.size)} · {item.userAccount || "—"}</span>
        <p className="truncate text-xs text-muted-foreground" title={item.storageName || undefined}>{item.storageName || text("admin.media.statusunbound")}</p>
        <Badge variant="outline">{!storageAvailable(item) && item.status === "ready" ? text("admin.media.storagedisabled") : text(mediaStatusKeys[item.status])}</Badge>
        <div className="flex items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className={iconBtn} disabled={!readable} aria-label={text("admin.ui.copyurlfor", {value: item.fileName})} title={text("admin.ui.copyurl")}>
                {copied === "path" || copied === "link" ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => copy("path")}>{text("admin.ui.copypath")}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copy("link")}>{text("admin.ui.copyfullurl")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="icon" variant="ghost" className={iconBtn} disabled={!readable} aria-label={text("admin.ui.preview3", {value: item.fileName})} title={text("admin.ui.preview")} onClick={event => { previewTrigger.current = event.currentTarget; setPreviewOpen(true); }}><Eye className="size-3.5" /></Button>
          {readable ? <Button size="icon" variant="ghost" className={iconBtn} aria-label={text("admin.ui.openinanewwindow", {value: item.fileName})} title={text("admin.ui.openinnewwindow")} asChild>
            <a href={mediaUrl(item)} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" /></a>
          </Button> : <Button size="icon" variant="ghost" className={iconBtn} disabled aria-label={text("admin.ui.openinanewwindow", {value: item.fileName})}><ExternalLink className="size-3.5" /></Button>}
          {canDelete && (
            <Dialog open={confirmOpen} onOpenChange={v => { if (pending) return; setConfirmOpen(v); if (!v) { setConfirmName(""); setError(""); } }}>
              <Button size="icon" variant="ghost" aria-label={text("admin.ui.delete", {value: item.fileName})} title={text("admin.ui.delete3")} className={iconBtn + " ml-auto"} onClick={event => { deleteTrigger.current = event.currentTarget; setConfirmOpen(true); }}><Trash2 className="size-3.5" /></Button>
              <DialogContent onCloseAutoFocus={event => { event.preventDefault(); if (deleteTrigger.current?.isConnected) deleteTrigger.current.focus(); else document.querySelector<HTMLButtonElement>("[data-media-upload]")?.focus(); }}>
                <DialogHeader>
                  <DialogTitle>{text("admin.ui.deletefile")}</DialogTitle>
                  <DialogDescription>{text("admin.ui.referencestothisfilewillnolonger")}</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">{text("admin.media.confirm", { name: item.fileName })}</p>
                  <Input value={confirmName} onChange={e => setConfirmName(e.target.value)} placeholder={item.fileName} aria-label={text("admin.ui.confirmfilename")} />
                  {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={pending}>{text("admin.ui.cancel")}</Button>
                  <Button variant="destructive" onClick={remove} disabled={pending || confirmName.trim() !== item.fileName}>{pending ? text("admin.ui.deleting") : text("admin.ui.delete3")}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
        {copied && <p role="status" className="break-words text-[11px] text-muted-foreground">{copied === "path" ? text("admin.ui.pathcopied") : copied === "link" ? text("admin.ui.urlcopied") : text("admin.ui.couldnotcopy")}</p>}
        {pendingNotice && <p role="status" className="text-xs text-muted-foreground">{text("admin.media.cleanuppending")}</p>}
        {item.accessType === "private" && !ownFile && <p className="text-xs text-muted-foreground">{text("admin.media.notowner")}</p>}
      </CardContent>
      <MediaPreview item={item} open={previewOpen} onOpenChange={setPreviewOpen} onCopy={copy} copied={copied} restoreFocus={() => previewTrigger.current?.focus()} />
    </Card>
  );
}

/* ── 上传组件 ────────────────────────────────────────────────────── */
type UploadJob = { file: File; uploadId: string; accessType: "public" | "private"; purpose: "media" | "article-image" | "site-brand" };
export function MediaUpload({ canWrite, onUploaded, purpose = "media" }: { canWrite: boolean; onUploaded?: () => void; purpose?: UploadJob["purpose"] }) {
  const text = useInterfaceText(), router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [accessType, setAccessType] = useState<"public" | "private">(purpose === "media" ? "private" : "public");
  const [retries, setRetries] = useState<UploadJob[]>([]);
  const failedJobs = useRef(new Map<string, UploadJob>()), busyRef = useRef(false), input = useRef<HTMLInputElement>(null);
  const key = (job: Omit<UploadJob, "uploadId">) => JSON.stringify([job.file.name, job.file.size, job.file.lastModified, job.accessType, job.purpose]);
  async function send(jobs: UploadJob[]) {
    if (!jobs.length || busyRef.current || !canWrite) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    let done = 0, failed = 0;
    try {
      for (const job of jobs) {
        const { file } = job, identity = key(job);
        if (file.size > 10 * 1024 * 1024) { failed++; setError(text("admin.media.oversize", { value: file.name })); continue; }
        const form = new FormData(); form.set("file", file); form.set("accessType", job.accessType); form.set("purpose", job.purpose); form.set("uploadId", job.uploadId);
        form.set("needThumbnail", kindOf(file.type) === "image" ? "true" : "false");
        try {
          const response = await fetch("/api/media/upload", { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
          const result = await response.json().catch(() => null);
          if (response.ok && result?.status === "ready") { done++; failedJobs.current.delete(identity); }
          else {
            failed++;
            const code = result?.failureCode;
            const permanent = [400, 413].includes(response.status) || ["UPLOAD_ID_CONTENT_CONFLICT", "UPLOAD_RESULT_NO_LONGER_AVAILABLE"].includes(code);
            if (permanent) failedJobs.current.delete(identity); else failedJobs.current.set(identity, job);
            const reason = code === "STORAGE_WRITE_REJECTED" ? "admin.media.writerejected" : code === "STORAGE_SETUP_REQUIRED" ? "admin.media.mappingrequired" : code === "STORAGE_UPLOAD_POSITION_NOT_CONFIGURED" ? "admin.media.notconfigured" : code === "UPLOAD_ID_CONTENT_CONFLICT" ? "admin.media.uploadconflict" : response.status === 409 || code === "UPLOAD_CLEANUP_PENDING" || code === "UPLOAD_RESULT_UNKNOWN" ? "admin.media.processing" : permanent ? "admin.media.rejected" : "admin.media.uploadfailed";
            setError(text(reason, { value: file.name }));
          }
        } catch { failed++; failedJobs.current.set(identity, job); setError(text("admin.media.uploadfailed", { value: file.name })); }
      }
    } finally {
      busyRef.current = false; setBusy(false); setRetries([...failedJobs.current.values()]);
      if (done) { setNotice(text("admin.ui.uploadedfiles", { value: done })); onUploaded?.(); }
      if (done || failed) router.refresh();
    }
  }
  function select(files: File[]) {
    const jobs = files.map(file => { const existing = failedJobs.current.get(key({ file, accessType, purpose })); return existing ? { ...existing, file } : { file, accessType, purpose, uploadId: crypto.randomUUID() }; });
    void send(jobs);
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <Select value={accessType} onValueChange={value => setAccessType(value as "public" | "private")} disabled={!canWrite || busy}><SelectTrigger className="h-9 w-auto min-w-28" aria-label={text("admin.media.uploadvisibility")}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="private">{text("admin.ui.private")}</SelectItem><SelectItem value="public">{text("admin.ui.public2")}</SelectItem></SelectContent></Select>
      <Button data-media-upload size="sm" disabled={!canWrite || busy} onClick={() => input.current?.click()}><Upload className="size-4" />{busy ? text("admin.ui.uploading") : text("admin.ui.upload")}</Button>
      <Input ref={input} disabled={!canWrite || busy} type="file" multiple accept="image/*,video/*,audio/*,application/pdf" className="hidden" aria-label={text("admin.ui.choosefiles")} onChange={event => { const files = Array.from(event.currentTarget.files || []); event.currentTarget.value = ""; select(files); }} />
      {retries.length > 0 && <Button size="sm" variant="outline" disabled={!canWrite || busy} onClick={() => void send(retries)}>{text("admin.media.retryuploads", { value: retries.length })}</Button>}
      {retries.length > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { failedJobs.current.clear(); setRetries([]); setError(""); setNotice(text("admin.media.retryreset")); }}>{text("admin.media.newupload")}</Button>}
      <p className="text-xs text-muted-foreground">{text("admin.ui.imagesvideoaudioorpdfupto")}</p>
    </div>
    {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
  </div>;
}

/* ── 媒体网格（列表页用） ────────────────────────────────────────── */
export function MediaGrid({ page, canWrite, currentAdminId, onDeleted, filtered }: { page: MediaPage; canWrite: boolean; currentAdminId: string; onDeleted?: () => void; filtered?: boolean }) {
  const text = useInterfaceText();
  if (!page.items.length) {
    return (
      <EmptyState icon={<ImageIcon />} title={text(filtered ? "admin.ui.nomatchingfiles" : "admin.ui.nofilesyet")}
        description={!filtered && canWrite ? text("admin.ui.uploadanimagetouseitin") : undefined} />
    );
  }
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {page.items.map(m => <MediaCard key={m.id} item={m} canWrite={canWrite} currentAdminId={currentAdminId} onDeleted={onDeleted} />)}
    </div>
  );
}

/* ── 媒体选择器 Drawer（编辑器/站点配置使用） ────────────────────── */
export function MediaPicker({ open, onOpenChange, onPick, canWrite, restoreFocus, purpose, kind = "image", listOnly = false }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (pick: MediaPick) => void;
  canWrite: boolean;
  purpose: UploadJob["purpose"];
  kind?: "image" | "video" | "audio" | "file";
  listOnly?: boolean;
  /** 关闭后把焦点交给调用方（如正文编辑器），而不是还给触发按钮。 */
  restoreFocus?: () => void;
}) {
  const text = useInterfaceText();
  const [page, setPage] = useState<MediaPage | null>(null);
  const [keyword, setKeyword] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  // 搜索词变化只在点“筛选”/回车时生效：applied 才是真正发给后端的那份。
  const [applied, setApplied] = useState("");
  const load = useCallback(async () => {
    const id = ++requestId.current; setLoading(true); setError("");
    const query = new URLSearchParams({ pageSize: "12", page: String(pageNo) });
    if (applied) query.set("keyword", applied);
    try {
      const response = await fetch(`/api/media?${query}`, { signal: AbortSignal.timeout(15000) });
      const data = await response.json().catch(() => null);
      if (id !== requestId.current) return;
      if (!response.ok || !data || !Array.isArray(data.items)) { setError(text("admin.media.loadfailed")); return; }
      setPage(data);
    } catch { if (id === requestId.current) setError(text("admin.media.loadfailed")); }
    finally { if (id === requestId.current) setLoading(false); }
  }, [applied, pageNo, text]);

  useEffect(() => { if (open) void load(); return () => { requestId.current++; }; }, [open, load]);
  const search = () => { const next = keyword.trim(); if (pageNo === 1 && applied === next) void load(); else { setPageNo(1); setApplied(next); } };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(92vw,48rem)] max-h-[85vh] overflow-y-auto"
        onCloseAutoFocus={e => { if (restoreFocus) { e.preventDefault(); restoreFocus(); } }}>
        <DialogHeader>
          <DialogTitle>{text("admin.ui.choosemedia")}</DialogTitle>
          <DialogDescription>{text("admin.ui.choosefromthelibraryoruploada")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input placeholder={text("admin.ui.searchfilenames")} value={keyword} onChange={e => setKeyword(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); search(); } }} className="h-9 min-w-0 flex-1 sm:max-w-xs" aria-label={text("admin.ui.searchmedia")} />
            <Button size="sm" variant="outline" onClick={search}>{text("admin.ui.filter")}</Button>
            {!listOnly && <div className="ml-auto max-w-full"><MediaUpload canWrite={canWrite} purpose={purpose} onUploaded={() => void load()} /></div>}
          </div>
          {error && <Alert variant="destructive"><AlertDescription>{error} <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()}>{text("admin.media.retry")}</Button></AlertDescription></Alert>}
          {loading || (!page && !error) ? (
            <SkeletonRegion label={text("admin.ui.loading")}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[0, 1, 2, 3].map(index => <Skeleton key={index} className="h-28" />)}
              </div>
            </SkeletonRegion>
          ) : !page ? null : (
            <>
            {!error && page.items.length === 0 && <EmptyState compact icon={<ImageIcon />}
              title={text(applied ? "admin.ui.nomatchingfiles" : "admin.ui.nofilesyet")}
              description={!applied && canWrite ? text("admin.ui.uploadanimagetouseitin") : undefined} />}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {page.items.map(m => (
                <Button variant="ghost" key={m.id} type="button" disabled={m.status !== "ready" || !storageAvailable(m) || m.accessType === "private" || (kind !== "file" && kindOf(m.mimeType) !== kind)}
                  title={m.accessType === "private" || (kind !== "file" && kindOf(m.mimeType) !== kind) ? text(kind === "image" ? "admin.media.publicimagesonly" : "admin.content.editor.publicmedia") : undefined}
                  onClick={() => { onPick({ fileKey: m.fileKey, url: m.url, alt: altFromName(m.fileName), mimeType: m.mimeType }); onOpenChange(false); }}
                  className="group relative h-auto flex-col items-stretch gap-0 overflow-hidden whitespace-normal rounded-md border bg-muted/30 p-0 text-left transition-colors hover:border-primary/50 hover:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border disabled:hover:bg-muted/30">
                  <div className="flex h-24 items-center justify-center bg-muted/40">
                    <MediaThumb item={m} readable={m.status === "ready" && storageAvailable(m) && m.accessType === "public"} fallbackIcon={<ImageIcon className="size-5 text-muted-foreground" />} />
                  </div>
                  <div className="space-y-1 p-2">
                    <p className="truncate text-xs font-medium">{m.fileName}</p>
                    <div className="flex items-center gap-1">
                      {m.accessType === "private" && <Lock className="size-3 text-amber-600 dark:text-amber-400" aria-label={text("admin.ui.private")} />}
                      <span className="text-[10px] text-muted-foreground">{fmtKB(m.size)}</span>
                    </div>
                  </div>
                </Button>
              ))}
            </div>
            {page.totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{text("admin.ui.total")}{page.total} {text("admin.ui.itemspage")}{page.page} / {page.totalPages} {text("admin.ui.page")}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page.page <= 1} onClick={() => setPageNo(page.page - 1)}>{text("admin.ui.previous")}</Button>
                  <Button size="sm" variant="outline" disabled={page.page >= page.totalPages} onClick={() => setPageNo(page.page + 1)}>{text("admin.ui.next")}</Button>
                </div>
              </div>
            )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
