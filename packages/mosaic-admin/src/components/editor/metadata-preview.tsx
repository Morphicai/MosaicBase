"use client";

import { useInterfaceText } from "@/components/providers";
import { Button } from "@/components/ui/button";
import type { useMetadataPreview } from "@/lib/metadata-references-client";

/** HTML passed here comes from Core's sanitized preview projection. */
export function ResolvedRichText({ html }: { html: string }) {
  return <div className="rich-text-content" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function MetadataPreviewValue({ value, richText = false }: { value: unknown; richText?: boolean }) {
  if (value === null || value === undefined) return null;
  if (richText && typeof value === "string") return <ResolvedRichText html={value} />;
  if (Array.isArray(value)) return <ul className="space-y-1">{value.map((item, index) => <li key={index}><MetadataPreviewValue value={item} /></li>)}</ul>;
  if (typeof value !== "object") return <span className="whitespace-pre-wrap break-words">{String(value)}</span>;
  if ("url" in value && typeof value.url === "string" && "mimeType" in value && typeof value.mimeType === "string") {
    return <span className="inline-flex min-w-0 items-center gap-2 break-all">
      {value.mimeType.startsWith("image/") && <img src={value.url} alt="" loading="lazy" className="size-10 shrink-0 rounded object-contain" />}
      {"name" in value && typeof value.name === "string" ? value.name : value.mimeType}
    </span>;
  }
  return <span className="break-all">{JSON.stringify(value)}</span>;
}

export function MetadataPreviewError({ retry }: { retry: () => void }) {
  const t = useInterfaceText();
  return <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive" role="alert">
    <span>{t("admin.content.reference.unavailable")}</span>
    <Button type="button" variant="outline" size="sm" onClick={retry}>{t("admin.content.reference.retry")}</Button>
  </div>;
}

export function MetadataFieldPreview({ preview, richText }: { preview: ReturnType<typeof useMetadataPreview>; richText?: boolean }) {
  const t = useInterfaceText();
  return <div className="space-y-1 text-sm" role="status">
    {preview.pending ? <span className="text-muted-foreground">{t("admin.content.reference.loading")}</span>
      : preview.failed || preview.value === undefined ? <MetadataPreviewError retry={preview.retry} />
      : <><MetadataPreviewValue value={preview.value} richText={richText} />
        {preview.language && <p className="text-xs text-muted-foreground">{preview.language}</p>}</>}
  </div>;
}
