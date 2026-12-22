"use client";

import { convertMetadataValue, type ContentReferenceField } from "@mosaic-base/site-contract";
import { MetadataFieldPreview } from "@/components/editor/metadata-preview";
import { writeMetadataDrag } from "@/lib/content-references";
import { useInterfaceText } from "@/components/providers";
import { useMetadataCandidates, useMetadataPreview, type MetadataCandidate } from "@/lib/metadata-references-client";
import { MetadataPickerView, MetadataPickerViewFields, type PickerAdapter, type PickerProps } from "./metadata-picker-view";

function compatible(target: ContentReferenceField["type"], source: MetadataCandidate, includeImage?: boolean) {
  if (source.type === target || (includeImage && source.type === "image")) return true;
  if (target === "file") return ["image", "video", "audio"].includes(source.type);
  if (target === "text" || target === "richText") return source.type !== "richText" && convertMetadataValue(source.value, "text") !== undefined;
  if (target === "number" || target === "boolean" || target === "link") return convertMetadataValue(source.value, target) !== undefined;
  if (target === "date" || target === "dateTime" || target === "enum") return source.type === "text" || source.type === "enum";
  return false;
}

function useAdapter(): PickerAdapter {
  return {
    t: useInterfaceText(), useCandidates: useMetadataCandidates, usePreview: useMetadataPreview,
    matches: compatible, writeDrag: writeMetadataDrag,
    preview: (value, richText) => <MetadataFieldPreview preview={value} richText={richText} />,
  };
}

export function MetadataPickerFields(props: PickerProps & { inline?: boolean; shortcut?: boolean; floating?: boolean }) {
  return <MetadataPickerViewFields {...props} adapter={useAdapter()} />;
}

export function MetadataPicker(props: PickerProps & { open: boolean; returnFocus?: () => void }) {
  return <MetadataPickerView {...props} adapter={useAdapter()} />;
}
