"use client";
import { useCallback, useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Image as ImageIcon, Lock, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { MediaItem, MediaPage, MediaPick } from "@/lib/contracts";

const TYPE_LABEL: Record<string, string> = { image: "图片", video: "视频", audio: "音频", pdf: "PDF", other: "文件" };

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

/* ── 媒体网格卡片（含删除拦截） ──────────────────────────────────── */
export function MediaCard({ item, canWrite, onDeleted }: { item: MediaItem; canWrite: boolean; onDeleted?: () => void }) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  async function remove() {
    setError("");
    const res = await fetch(`/api/media/${item.id}`, { method: "DELETE", headers: { Origin: window.location.origin } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || data.error || "删除失败");
      return;
    }
    setConfirmOpen(false);
    onDeleted?.();
    start(() => router.refresh());
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex h-28 items-center justify-center bg-muted/40">
        <MediaThumb item={item} fallbackIcon={<ImageIcon className="size-6" />} fallbackLabel={TYPE_LABEL[kindOf(item.mimeType)]} />
      </div>
      <CardContent className="space-y-2 p-3">
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 flex-1 truncate text-xs font-medium">{item.fileName}</p>
          {item.accessType === "private" && <Lock className="size-3 shrink-0 text-amber-600 dark:text-amber-400" aria-label="私有" />}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-muted-foreground">{fmtKB(item.size)} · {item.userAccount || "—"}</span>
          {canWrite && (
            <Dialog open={confirmOpen} onOpenChange={v => { setConfirmOpen(v); if (!v) { setConfirmName(""); setError(""); } }}>
              <Button size="icon" variant="ghost" aria-label={`删除 ${item.fileName}`} className="size-7" onClick={() => setConfirmOpen(true)}><Trash2 className="size-3.5" /></Button>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>删除文件</DialogTitle>
                  <DialogDescription>删除后引用此文件的位置会显示占位或空白。请确认。</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">输入文件名 <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{item.fileName}</code> 确认删除。</p>
                  <Input value={confirmName} onChange={e => setConfirmName(e.target.value)} placeholder={item.fileName} aria-label="确认文件名" />
                  {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={pending}>取消</Button>
                  <Button variant="destructive" onClick={remove} disabled={pending || confirmName.trim() !== item.fileName}>{pending ? "删除中…" : "删除"}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/* ── 上传组件 ────────────────────────────────────────────────────── */
export function MediaUpload({ canWrite, onUploaded }: { canWrite: boolean; onUploaded?: () => void }) {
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
      if (res.ok) done++; else { failed++; setError(data.message || data.error || `上传失败：${file.name}`); }
    }
    setBusy(false);
    if (done) { setNotice(`已上传 ${done} 个文件`); onUploaded?.(); startTransitionRefresh(); }
    if (failed && !done) setError(e => e || `上传失败 ${failed} 个文件`);
  }
  function startTransitionRefresh() { router.refresh(); }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!canWrite || busy} onClick={() => document.getElementById("media-upload-input")?.click()}>
          <Upload className="size-4" />{busy ? "上传中…" : "上传"}
        </Button>
        <input id="media-upload-input" type="file" multiple accept="image/*,video/*,audio/*,application/pdf" className="hidden" aria-label="选择文件" onChange={e => upload(e.target.files)} />
        <p className="text-xs text-muted-foreground">图片 / 视频 / 音频 / PDF，单文件 ≤ 10MB</p>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
    </div>
  );
}

/* ── 媒体网格（列表页用） ────────────────────────────────────────── */
export function MediaGrid({ page, canWrite, onDeleted }: { page: MediaPage; canWrite: boolean; onDeleted?: () => void }) {
  if (!page.items.length) {
    return (
      <div className="rounded-lg border border-dashed bg-muted/20 px-6 py-16 text-center">
        <ImageIcon className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">还没有文件</p>
        <p className="mt-1 text-xs text-muted-foreground">上传第一张图片后即可在文章与站点配置中使用。</p>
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
export function MediaPicker({ open, onOpenChange, onPick, canWrite }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (pick: MediaPick) => void;
  canWrite: boolean;
}) {
  const [page, setPage] = useState<MediaPage | null>(null);
  const [keyword, setKeyword] = useState("");
  const [error, setError] = useState("");
  const [, start] = useTransition();

  const load = useCallback(async () => {
    setError("");
    const q = new URLSearchParams({ pageSize: "12" });
    if (keyword) q.set("keyword", keyword);
    const res = await fetch(`/api/media?${q}`, { headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.message || data.error || "加载失败"); return; }
    setPage(data);
  }, [keyword]);

  useEffect(() => { if (open) load(); }, [open, load]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>选择媒体</DialogTitle>
          <DialogDescription>从媒体库选择，或上传新文件。</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Input placeholder="搜索文件名" value={keyword} onChange={e => setKeyword(e.target.value)} className="h-9 max-w-xs" aria-label="搜索媒体" />
            <Button size="sm" variant="outline" onClick={() => start(() => load())}>筛选</Button>
            <div className="ml-auto"><MediaUpload canWrite={canWrite} onUploaded={() => start(() => load())} /></div>
          </div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {!page ? (
            <p className="py-12 text-center text-sm text-muted-foreground">加载中…</p>
          ) : (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {page.items.map(m => (
                <button key={m.id} type="button" onClick={() => { onPick({ fileKey: m.fileKey, url: m.url, alt: m.fileName, mimeType: m.mimeType }); onOpenChange(false); }}
                  className="group relative overflow-hidden rounded-md border bg-muted/30 text-left transition-colors hover:border-primary/50 hover:bg-accent/50">
                  <div className="flex h-24 items-center justify-center bg-muted/40">
                    <MediaThumb item={m} fallbackIcon={<ImageIcon className="size-5 text-muted-foreground" />} />
                  </div>
                  <div className="space-y-1 p-2">
                    <p className="truncate text-xs font-medium">{m.fileName}</p>
                    <div className="flex items-center gap-1">
                      {m.accessType === "private" && <Lock className="size-3 text-amber-600 dark:text-amber-400" aria-label="私有" />}
                      <span className="text-[10px] text-muted-foreground">{fmtKB(m.size)}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
