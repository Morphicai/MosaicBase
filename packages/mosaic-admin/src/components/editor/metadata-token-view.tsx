"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { NodeViewWrapper, useEditorState, type Editor, type NodeViewProps } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { isTranslationReference, type MetadataReference, type TranslationReference } from "@mosaic-base/site-contract";
import { MetadataPicker } from "@/components/editor/metadata-picker";
import { MetadataReferenceActions } from "@/components/editor/metadata-reference-actions";
import { useInterfaceText } from "@/components/providers";
import { isMetadataReference, referenceLabel, type ReferenceTarget } from "@/lib/content-references";
import { useMetadataProjection } from "@/lib/metadata-references-client";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { TranslationPickerFields } from "./translation-picker";

type InlineReference = MetadataReference | TranslationReference;

export const plainMetadataNode = "textMetadata";
export const richTextMetadataNode = "metadataText";
export const richImageMetadataNode = "metadataImage";

function readReference(type: string, marker: unknown): InlineReference | undefined {
  if (typeof marker !== "string") return;
  if (type === plainMetadataNode) {
    try {
      const value: unknown = JSON.parse(marker);
      if (isMetadataReference(value) || isTranslationReference(value)) return value;
    } catch { /* Ignore malformed reference attributes pasted from HTML. */ }
  } else if (type === richTextMetadataNode || type === richImageMetadataNode) {
    const [group, field, , language] = marker.split(":");
    if (group && field) return { kind: "ref", scope: "shared", group, field, ...(language && language !== "follow" && { language }) };
  }
}

export const readPlainMetadata = (marker: unknown) => readReference(plainMetadataNode, marker);

export function metadataTokenAttrs(reference: InlineReference, type: string) {
  return {
    marker: type === plainMetadataNode || reference.kind === "message" ? JSON.stringify(reference) :
      [reference.group, reference.field, type === richImageMetadataNode ? "image" : "text", reference.language ?? "follow"].join(":"),
    label: referenceLabel(reference),
  };
}

const tokenKey = (type: string, marker: string) => `${type}:${marker}`;
const tokenField = (type: string) => ({ type: type === richImageMetadataNode ? "image" as const : "text" as const });
const TokenContext = createContext<{ target?: ReferenceTarget; values: Map<string, unknown>; pending: boolean; disabled: boolean }>({
  values: new Map(), pending: false, disabled: true,
});

export function MetadataTokenPreviews({ editor, target, disabled, children }: {
  editor: Editor | null; target?: ReferenceTarget; disabled: boolean; children: ReactNode;
}) {
  const entries = useEditorState({ editor, selector: ({ editor }) => {
    const refs = new Map<string, { field: ReturnType<typeof tokenField>; value: InlineReference }>();
    editor?.state.doc.descendants(node => {
      const type = node.type.name;
      const marker = node.attrs.marker;
      const value = readReference(type, marker);
      if (value && (value.kind === "ref" || target?.translations)) refs.set(tokenKey(type, marker), { field: tokenField(type), value });
    });
    return Array.from(refs);
  } }) ?? [];
  const projection = useMetadataProjection(target ?? {}, target ? entries.slice(0, 100).map(([, input], index) =>
    ({ ...input, path: target.path, key: `token${index}` })) : []);
  const values = new Map(entries.map(([key], index) => [key, projection.data?.[`token${index}`]]));
  return <TokenContext.Provider value={{ target, values, pending: projection.pending, disabled }}>{children}</TokenContext.Provider>;
}

export function MetadataTokenView({ node, editor, getPos }: NodeViewProps) {
  const t = useInterfaceText();
  const { target, values, pending, disabled } = useContext(TokenContext);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { name: type } = node.type;
  const { marker, label } = node.attrs;
  const reference = readReference(type, marker);
  const value = values.get(tokenKey(type, marker));
  const image = type === richImageMetadataNode;
  const picture = image && value && typeof value === "object" && "url" in value && typeof value.url === "string" ? value : undefined;
  const sourceLabel = reference ? referenceLabel(reference) : label;
  const display = typeof value === "string" ? value : pending ? "…" : reference?.kind === "message" ? reference.fallback.text : sourceLabel;
  const canEdit = target && reference && !disabled;
  const attribute = type === plainMetadataNode ? "data-mosaic-text-reference" : "data-mosaic-metadata";

  function changeReference(next?: InlineReference) {
    const position = getPos();
    if (typeof position !== "number") return;
    const current = editor.state.doc.nodeAt(position);
    if (current?.type !== node.type) return;
    const transaction = closeHistory(editor.state.tr);
    if (next) transaction.setNodeMarkup(position, undefined, metadataTokenAttrs(next, type));
    else transaction.delete(position, position + current.nodeSize);
    editor.view.dispatch(transaction);
    editor.commands.focus();
  }

  return <NodeViewWrapper as={image ? "div" : "span"} contentEditable={false} {...{ [attribute]: marker }}
    className={image ? "metadata-reference metadata-reference-image" : "metadata-reference metadata-reference-inline"}>
    <span data-drag-handle title={sourceLabel} className="metadata-reference-value">
      {picture && typeof picture.url === "string"
        ? <img src={picture.url} alt={"name" in picture && typeof picture.name === "string" ? picture.name : sourceLabel} />
        : <span aria-busy={pending || undefined}>{display}</span>}
    </span>
    {canEdit && <MetadataReferenceActions onReplace={() => setPickerOpen(true)} onRemove={() => changeReference()} />}
    {canEdit && pickerOpen && reference.kind === "ref" && <MetadataPicker open onOpenChange={setPickerOpen} target={{ ...target, field: tokenField(type) }}
      initial={reference} returnFocus={() => editor.commands.focus()}
      onPick={changeReference} />}
    {canEdit && pickerOpen && reference.kind === "message" && <Dialog open onOpenChange={setPickerOpen}>
      <DialogContent><DialogTitle>{sourceLabel}</DialogTitle>
        <TranslationPickerFields target={target} initial={reference} onPick={next => { changeReference(next); setPickerOpen(false); }} />
      </DialogContent>
    </Dialog>}
  </NodeViewWrapper>;
}
