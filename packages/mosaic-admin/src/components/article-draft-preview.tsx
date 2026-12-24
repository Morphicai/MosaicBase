"use client";

import { MetadataPreviewError, ResolvedRichText } from "@/components/editor/metadata-preview";
import { useInterfaceText } from "@/components/providers";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import type { ArticleInput } from "@/lib/contracts";
import { useMetadataProjection } from "@/lib/metadata-references-client";

const coverField = { type: "image", storage: "url" } as const;

export function ArticleDraftPreview({ open, onOpenChange, draft, coverLimit }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: ArticleInput;
  coverLimit: number;
}) {
  const t = useInterfaceText();
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[88dvh] w-[min(94vw,52rem)] overflow-y-auto p-0">
      <DialogHeader className="border-b px-6 py-4 pr-12">
        <DialogTitle>{t("admin.content.reference.articlepreview")}</DialogTitle>
        <DialogDescription>{t("admin.content.reference.articlepreviewdescription")}</DialogDescription>
      </DialogHeader>
      {open && <PreviewArticle draft={draft} coverLimit={coverLimit} />}
    </DialogContent>
  </Dialog>;
}

function PreviewArticle({ draft, coverLimit }: { draft: ArticleInput; coverLimit: number }) {
  const t = useInterfaceText();
  const { metadataReferences: refs, coverImages = [], language } = draft;
  const coverPaths = coverImages.map((_, index) => `coverImages.${index}`);
  const projection = useMetadataProjection({ locale: language }, [
    { path: "title", field: { type: "text", maxLength: 200 }, value: refs?.title ?? draft.title },
    { path: "summary", field: { type: "text" }, value: refs?.summary ?? draft.summary },
    { path: "content", field: { type: "richText", maxLength: 1024 * 1024 }, value: refs?.content ?? draft.content },
    ...(refs?.coverImages ? [{ path: "coverImages", field: { type: "list", items: coverField, maxItems: coverLimit } as const, value: refs.coverImages }]
      : coverPaths.map(path => ({ path, field: coverField, value: refs?.[path] }))),
  ]);
  if (projection.pending) return <SkeletonRegion label={t("admin.content.reference.loading")} className="px-6 py-5">
    <div className="space-y-3"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-3/4" /></div>
  </SkeletonRegion>;
  const { data } = projection;
  const covers = refs?.coverImages ? data?.coverImages : coverPaths.map((path, index) => refs?.[path] ? data?.[path] : coverImages[index]);
  const images = Array.isArray(covers) ? covers.filter((url): url is string => typeof url === "string" &&
    // oxlint-disable-next-line no-control-regex -- Reject C0 controls in preview image URLs.
    /^(https?:\/\/|\/(?!\/))/i.test(url) && !/[\x00-\x1f\\]/.test(url)) : [];
  const title = typeof data?.title === "string" && data.title ? data.title : t("admin.ui.untitled");
  return <article className="space-y-5 px-6 pb-8 sm:px-9" lang={language}>
    {(projection.failed || Object.keys(projection.issues ?? {}).length > 0) && <MetadataPreviewError retry={projection.retry} />}
    <header className="space-y-3">
      <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
      {typeof data?.summary === "string" && data.summary && <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{data.summary}</p>}
    </header>
    {images.length > 0 && <div className={images.length > 1 ? "grid gap-3 sm:grid-cols-2" : undefined}>
      {images.map((url, index) => <img key={index} src={url} alt="" className="max-h-80 w-full rounded-lg bg-muted object-contain" />)}
    </div>}
    {typeof data?.content === "string" && data.content ? <ResolvedRichText html={data.content} />
      : !projection.failed && !projection.issues?.content && <p className="text-sm text-muted-foreground">{t("admin.ui.nocontentyet")}</p>}
  </article>;
}
