"use client";
import { useInterfaceText } from "@/components/providers";
import { useCallback, useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, Eye, Image as ImageIcon, Lock, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { MediaItem, MediaPage, MediaPick } from "@/lib/contracts";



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

/** 剪贴板：优先异步 API（仅安全上下文可用）；非 https 的内网访问时降级为 execCommand。 */
async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 降级 */ }
  try {
    const box = document.createElement("textarea");
    box.value = text; box.setAttribute("readonly", "");
    box.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.appendChild(box); box.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(box);
    return ok;
  } catch { return false; }
}

/** 插图默认 alt：去掉扩展名，保留中文原名。 */
function altFromName(name: string) {
  return name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
}

/* ── 媒体缩略图（含 404 / 加载失败时退化到图标） ─────────────────── */
/**
 * 用缩略图或公开 URL 渲染 <img>；图片加载失败（403/404/格式不支持）时
 * 本地状态降级，改回图标占位。`loading="lazy"` 减少首屏带宽。
 */
function MediaThumb({ item, fallbackIcon, fallbackLabel }: { item: MediaItem; fallbackIcon: ReactNode; fallbackLabel?: string }) {
  const [failed, setFailed] = useState(false);
  const isImage = kindOf(item.mimeType) === "image";
  // 优先缩略图：尺寸小。兜底代理 URL（命中 Core 的 accessType=public 时匿名可读）。
  const proxyUrl = item.url && item.url.startsWith("/api/proxy/file/") ? item.url : "";
  const src = item.thumbnailUrl || proxyUrl;
  if (!isImage || !src || failed) {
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
function MediaPreview({ item, open, onOpenChange, onCopy }: { item: MediaItem; open: boolean; onOpenChange: (v: boolean) => void; onCopy: (kind: "path" | "link") => void }) {
  const text = useInterfaceText();
  const [broken, setBroken] = useState(false);
  const kind = kindOf(item.mimeType);
  const rows: [string, string][] = [
    [text("admin.ui.originalfilename"), item.originalName || text("admin.ui.legacyfileoriginalnameunavailable")],
    [text("admin.ui.path"), item.url],
    [text("admin.ui.typesize"), `${item.mimeType || "—"} · ${fmtKB(item.size)}`],
    [text("admin.ui.visibility"), item.accessType === "public" ? text("admin.ui.publicanyonecanaccess") : text("admin.ui.privateunavailableonpublicpages")],
    [text("admin.ui.uploadedby"), item.userAccount || "—"],
  ];
  return (
    <Dialog open={open} onOpenChange={v => { onOpenChange(v); if (v) setBroken(false); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{item.fileName}</DialogTitle>
          <DialogDescription>{text("admin.ui.previewusesthesamepublicaddressas")}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-40 items-center justify-center rounded-md border bg-muted/30 p-2">
          {broken ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              {item.accessType === "private" ? text("admin.ui.privatefilescannotbeprevieweddirectlyin") : text("admin.ui.couldnotloadthefileitmay")}
            </p>
          ) : kind === "image" ? (
            <img src={item.url} alt={item.fileName} className="max-h-[60vh] max-w-full object-contain" onError={() => setBroken(true)} />
          ) : kind === "video" ? (
            <video src={item.url} controls className="max-h-[60vh] max-w-full" onError={() => setBroken(true)} />
          ) : kind === "audio" ? (
            <audio src={item.url} controls className="w-full" onError={() => setBroken(true)} />
          ) : (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">{text("admin.ui.thisformathasnoinlinepreviewopen")}</p>
          )}
        </div>
        <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-all">{v}</dd></div>))}
        </dl>
        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => onCopy("path")}><Copy className="size-3.5" />{text("admin.ui.copypath")}</Button>
            <Button size="sm" variant="outline" onClick={() => onCopy("link")}><Copy className="size-3.5" />{text("admin.ui.copyfullurl")}</Button>
          </div>
          <Button size="sm" variant="outline" asChild><a href={item.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" />{text("admin.ui.openinnewwindow")}</a></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── 媒体网格卡片（复制 / 预览 / 打开 / 删除拦截） ───────────────── */
export function MediaCard({ item, canWrite, onDeleted }: { item: MediaItem; canWrite: boolean; onDeleted?: () => void }) {
  const text = useInterfaceText();
  const TYPE_LABEL: Record<string, string> = { image: text("admin.ui.image"), video: text("admin.ui.video"), audio: text("admin.ui.audio"), pdf: "PDF", other: text("admin.ui.file") };
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<"" | "path" | "link" | "fail">("");
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy(kind: "path" | "link") {
    const text = kind === "path" ? item.url : window.location.origin + item.url;
    setCopied((await copyText(text)) ? kind : "fail");
  }

  async function remove() {
    setError("");
    const res = await fetch(`/api/media/${item.id}`, { method: "DELETE", headers: { Origin: window.location.origin } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || data.error || text("admin.ui.couldnotdelete"));
      return;
    }
    setConfirmOpen(false);
    onDeleted?.();
    start(() => router.refresh());
  }

  const iconBtn = "size-7";
  return (
    <Card className="overflow-hidden">
      <Button variant="ghost" type="button" onClick={() => setPreviewOpen(true)} aria-label={text("admin.ui.preview3", {value: item.fileName})}
        className="flex h-28 w-full p-0 items-center justify-center bg-muted/40 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
        <MediaThumb item={item} fallbackIcon={<ImageIcon className="size-6" />} fallbackLabel={TYPE_LABEL[kindOf(item.mimeType)]} />
      </Button>
      <CardContent className="space-y-2 p-3">
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 flex-1 truncate text-xs font-medium" title={item.fileName}>{item.fileName}</p>
          {item.accessType === "private" && <Lock className="size-3 shrink-0 text-amber-600 dark:text-amber-400" aria-label={text("admin.ui.private")} />}
        </div>
        <span className="block text-[11px] text-muted-foreground">{fmtKB(item.size)} · {item.userAccount || "—"}</span>
        <div className="flex items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className={iconBtn} aria-label={text("admin.ui.copyurlfor", {value: item.fileName})} title={text("admin.ui.copyurl")}>
                {copied === "path" || copied === "link" ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => copy("path")}>{text("admin.ui.copypath")}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copy("link")}>{text("admin.ui.copyfullurl")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="icon" variant="ghost" className={iconBtn} aria-label={text("admin.ui.preview3", {value: item.fileName})} title={text("admin.ui.preview")} onClick={() => setPreviewOpen(true)}><Eye className="size-3.5" /></Button>
          <Button size="icon" variant="ghost" className={iconBtn} aria-label={text("admin.ui.openinanewwindow", {value: item.fileName})} title={text("admin.ui.openinnewwindow")} asChild>
            <a href={item.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" /></a>
          </Button>
          <span role="status" aria-live="polite" className={"ml-1 text-[11px] " + (copied === "fail" ? "text-destructive" : "text-emerald-600 dark:text-emerald-400")}>
            {copied === "path" ? text("admin.ui.pathcopied") : copied === "link" ? text("admin.ui.urlcopied") : copied === "fail" ? text("admin.ui.couldnotcopy") : ""}
          </span>
          {canWrite && (
            <Dialog open={confirmOpen} onOpenChange={v => { setConfirmOpen(v); if (!v) { setConfirmName(""); setError(""); } }}>
              <Button size="icon" variant="ghost" aria-label={text("admin.ui.delete", {value: item.fileName})} title={text("admin.ui.delete3")} className={iconBtn + " ml-auto"} onClick={() => setConfirmOpen(true)}><Trash2 className="size-3.5" /></Button>
              <DialogContent>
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
      </CardContent>
      <MediaPreview item={item} open={previewOpen} onOpenChange={setPreviewOpen} onCopy={copy} />
    </Card>
  );
}

/* ── 上传组件 ────────────────────────────────────────────────────── */
export function MediaUpload({ canWrite, onUploaded }: { canWrite: boolean; onUploaded?: () => void }) {
  const text = useInterfaceText();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true); setError(""); setNotice("");
    let done = 0, failed = 0;
    for (const file of Array.from(files)) {
      if (file.size > 10 * 1024 * 1024) { failed++; continue; }
      const fd = new FormData();
      fd.append("file", file);
      fd.append("needThumbnail", kindOf(file.type) === "image" ? "true" : "false");
      const res = await fetch("/api/media/upload", { method: "POST", headers: { Origin: window.location.origin }, body: fd });
      const data = await res.json().catch(() => ({}));
      if (res.ok) done++; else { failed++; setError(data.message || data.error || text("admin.ui.uploadfailed", {value: file.name})); }
    }
    setBusy(false);
    if (done) { setNotice(text("admin.ui.uploadedfiles", {value: done})); onUploaded?.(); startTransitionRefresh(); }
    if (failed && !done) setError(e => e || text("admin.ui.filesfailedtoupload", {value: failed}));
  }
  function startTransitionRefresh() { router.refresh(); }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!canWrite || busy} onClick={() => document.getElementById("media-upload-input")?.click()}>
          <Upload className="size-4" />{busy ? text("admin.ui.uploading") : text("admin.ui.upload")}
        </Button>
        <Input id="media-upload-input" type="file" multiple accept="image/*,video/*,audio/*,application/pdf" className="hidden" aria-label={text("admin.ui.choosefiles")} onChange={e => upload(e.target.files)} />
        <p className="text-xs text-muted-foreground">{text("admin.ui.imagesvideoaudioorpdfupto")}</p>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
    </div>
  );
}

/* ── 媒体网格（列表页用） ────────────────────────────────────────── */
export function MediaGrid({ page, canWrite, onDeleted }: { page: MediaPage; canWrite: boolean; onDeleted?: () => void }) {
  const text = useInterfaceText();
  if (!page.items.length) {
    return (
      <div className="rounded-lg border border-dashed bg-muted/20 px-6 py-16 text-center">
        <ImageIcon className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">{text("admin.ui.nofilesyet")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{text("admin.ui.uploadanimagetouseitin")}</p>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {page.items.map(m => <MediaCard key={m.id} item={m} canWrite={canWrite} onDeleted={onDeleted} />)}
    </div>
  );
}

/* ── 媒体选择器 Drawer（编辑器/站点配置使用） ────────────────────── */
export function MediaPicker({ open, onOpenChange, onPick, canWrite, restoreFocus }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (pick: MediaPick) => void;
  canWrite: boolean;
  /** 关闭后把焦点交给调用方（如正文编辑器），而不是还给触发按钮。 */
  restoreFocus?: () => void;
}) {
  const text = useInterfaceText();
  const [page, setPage] = useState<MediaPage | null>(null);
  const [keyword, setKeyword] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const [error, setError] = useState("");
  const [, start] = useTransition();

  // 搜索词变化只在点“筛选”/回车时生效：applied 才是真正发给后端的那份。
  const [applied, setApplied] = useState("");
  const load = useCallback(async () => {
    setError("");
    const q = new URLSearchParams({ pageSize: "12", page: String(pageNo) });
    if (applied) q.set("keyword", applied);
    const res = await fetch(`/api/media?${q}`, { headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.message || data.error || text("admin.ui.couldnotload")); return; }
    setPage(data);
  }, [applied, pageNo]);

  useEffect(() => { if (open) load(); }, [open, load]);
  const search = () => { setPageNo(1); setApplied(keyword.trim()); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto"
        onCloseAutoFocus={e => { if (restoreFocus) { e.preventDefault(); restoreFocus(); } }}>
        <DialogHeader>
          <DialogTitle>{text("admin.ui.choosemedia")}</DialogTitle>
          <DialogDescription>{text("admin.ui.choosefromthelibraryoruploada")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Input placeholder={text("admin.ui.searchfilenames")} value={keyword} onChange={e => setKeyword(e.target.value)} onKeyDown={e => { if (e.key === "Enter") search(); }} className="h-9 max-w-xs" aria-label={text("admin.ui.searchmedia")} />
            <Button size="sm" variant="outline" onClick={search}>{text("admin.ui.filter")}</Button>
            <div className="ml-auto"><MediaUpload canWrite={canWrite} onUploaded={() => start(() => load())} /></div>
          </div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {!page ? (
            <p className="py-12 text-center text-sm text-muted-foreground">{text("admin.ui.loading")}</p>
          ) : (
            <>
            {page.items.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">{applied ? text("admin.ui.nomatchingfiles") : text("admin.ui.yourmedialibraryisemptyuploadan")}</p>}
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {page.items.map(m => (
                <Button variant="ghost" key={m.id} type="button" disabled={m.accessType === "private"}
                  title={m.accessType === "private" ? text("admin.ui.privatefilescannotappearonpublicpages") : undefined}
                  onClick={() => { onPick({ fileKey: m.fileKey, url: m.url, alt: altFromName(m.fileName), mimeType: m.mimeType }); onOpenChange(false); }}
                  className="group relative h-auto flex-col items-stretch gap-0 overflow-hidden whitespace-normal rounded-md border bg-muted/30 p-0 text-left transition-colors hover:border-primary/50 hover:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border disabled:hover:bg-muted/30">
                  <div className="flex h-24 items-center justify-center bg-muted/40">
                    <MediaThumb item={m} fallbackIcon={<ImageIcon className="size-5 text-muted-foreground" />} />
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
