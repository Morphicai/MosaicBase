"use client";

import { useRef, type RefObject } from "react";
import { ContentReferenceField, type ContentReferenceFieldProps } from "@/components/content-reference-field";
import { MetadataPreviewError, ResolvedRichText } from "@/components/editor/metadata-preview";
import { RichEditor, type RichEditorHandle } from "@/components/editor/rich-editor";
import { useInterfaceText } from "@/components/providers";
import type { ReferenceTarget } from "@/lib/content-references";
import { useMetadataPreview } from "@/lib/metadata-references-client";

export function RichContentReference({ value, onChange, editorRef, placeholder, ...props }:
  Omit<ContentReferenceFieldProps, "children" | "richEditor"> & {
    value: string; onChange: (html: string) => void; editorRef?: RefObject<RichEditorHandle | null>; placeholder?: string;
  }) {
  const internalRef = useRef<RichEditorHandle>(null);
  const ref = editorRef ?? internalRef;
  return <ContentReferenceField {...props} richEditor={ref}>
    {({ onShortcut, onDropReference }) => <RichEditor ref={ref} value={value} onChange={onChange} readOnly={props.disabled}
      metadataTarget={props.target} onMetadataShortcut={onShortcut} onDropReference={onDropReference} placeholder={placeholder} />}
  </ContentReferenceField>;
}

export function RichContentPreview({ target, value }: { target: ReferenceTarget; value: unknown }) {
  const text = useInterfaceText();
  const preview = useMetadataPreview(target, value);
  if (preview.pending) return <p role="status" className="text-sm text-muted-foreground">{text("admin.content.reference.loading")}</p>;
  if (preview.failed) return <MetadataPreviewError retry={preview.retry} />;
  return typeof preview.value === "string" && preview.value ? <ResolvedRichText html={preview.value} />
    : <p className="text-sm text-muted-foreground">{text("admin.ui.nocontentyet")}</p>;
}
