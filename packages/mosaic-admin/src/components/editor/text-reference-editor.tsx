"use client";

import { useEffect, useImperativeHandle, type Ref } from "react";
import { EditorContent, Node, useEditor, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { MetadataTextValue, MetadataReference, TranslationReference } from "@mosaic-base/site-contract";
import { typeMetadataShortcut, shortcutIsPresent, type MetadataShortcut } from "@/components/editor/metadata-shortcut";
import { dropMetadata, metadataTokenNode } from "@/components/editor/metadata-token";
import { MetadataTokenPreviews, metadataTokenAttrs, plainMetadataNode as token, readPlainMetadata } from "@/components/editor/metadata-token-view";
import type { ReferenceTarget } from "@/lib/content-references";
import { cn } from "@/lib/utils";

type Part = MetadataTextValue["parts"][number];
export type TextReferenceHandle = { insert: (reference: MetadataReference | TranslationReference, range?: MetadataShortcut["range"]) => boolean; focus: () => void };

const plainDocument = Node.create({ name: "doc", topNode: true, content: "paragraph" });
const extensions = [
  plainDocument,
  StarterKit.configure({
    document: false, blockquote: false, bold: false, bulletList: false, code: false, codeBlock: false,
    heading: false, horizontalRule: false, italic: false, link: false, listItem: false, listKeymap: false,
    orderedList: false, strike: false, underline: false, trailingNode: false,
  }),
  metadataTokenNode(token, "data-mosaic-text-reference"),
];

function asNodes(parts: Part[]): JSONContent[] {
  return parts.flatMap(part => typeof part !== "string"
    ? [{ type: token, attrs: metadataTokenAttrs(part, token) }]
    : part.split(/\r\n?|\n/).flatMap((line, index) => [
      ...(index ? [{ type: "hardBreak" }] : []),
      ...(line ? [{ type: "text", text: line }] : []),
    ]));
}

function asDocument(parts: Part[]): JSONContent {
  return { type: "doc", content: [{ type: "paragraph", content: asNodes(parts) }] };
}

function asParts(doc: JSONContent): Part[] {
  const parts: Part[] = [];
  for (const node of doc.content?.[0]?.content ?? []) {
    if (node.type === token) {
      const reference = readPlainMetadata(node.attrs?.marker);
      if (reference) parts.push(reference);
    } else {
      const literal = node.type === "hardBreak" ? "\n" : node.text ?? "";
      const previous = parts.at(-1);
      if (typeof previous === "string") parts[parts.length - 1] = previous + literal;
      else if (literal) parts.push(literal);
    }
  }
  return parts;
}

export function TextReferenceEditor({ parts, onChange, multiline = false, disabled, label, initialSelection, editorRef, target, onShortcut, onDropReference }: {
  parts: Part[];
  onChange: (parts: Part[]) => void;
  multiline?: boolean;
  disabled: boolean;
  label: string;
  initialSelection?: { from: number; to: number };
  editorRef: Ref<TextReferenceHandle>;
  target: ReferenceTarget;
  onShortcut: (shortcut: MetadataShortcut) => void;
  onDropReference: () => void;
}) {
  const content = asDocument(parts);
  const editor = useEditor({
    immediatelyRender: false,
    content,
    editable: !disabled,
    extensions,
    editorProps: {
      attributes: {
        class: cn("rounded-md border border-input px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          multiline ? "min-h-20" : "min-h-9", disabled && "bg-muted/30"),
        role: "textbox",
        "aria-label": label,
        "aria-multiline": String(multiline),
        "aria-readonly": String(disabled),
        dir: "auto",
      },
      handleTextInput(view, from, to, input) {
        return typeMetadataShortcut(view, from, to, input, onShortcut);
      },
      handleKeyDown(view, event) {
        if (event.key !== "Enter" || event.isComposing) return false;
        event.preventDefault();
        if (multiline && view.editable) view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.hardBreak.create()).scrollIntoView());
        return true;
      },
      handlePaste(view, event, slice) {
        let containsReference = false;
        slice.content.descendants(node => { if (node.type.name === token) containsReference = true; });
        if (containsReference) return false;
        const literal = event.clipboardData?.getData("text/plain");
        if (!literal) return false;
        const nodes = asNodes([multiline ? literal : literal.replace(/[\r\n]+/g, " ")]).map(node => view.state.schema.nodeFromJSON(node));
        view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0)).scrollIntoView());
        return true;
      },
      handleDrop(view, event) {
        return dropMetadata(view, event, (reference, image) => image ? undefined : view.state.schema.nodes[token].create(metadataTokenAttrs(reference, token)), onDropReference);
      },
    },
    onCreate({ editor }) {
      const end = editor.state.doc.content.size - 1;
      editor.commands.setTextSelection(initialSelection
        ? { from: Math.min(initialSelection.from + 1, end), to: Math.min(initialSelection.to + 1, end) }
        : end);
    },
    onUpdate({ editor }) {
      const next = asParts(editor.getJSON());
      onChange(target.translations ? next : next.filter(part => typeof part === "string" || part.kind === "ref"));
    },
  });

  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  useEffect(() => {
    if (!editor) return;
    const next = editor.schema.nodeFromJSON(asDocument(parts));
    if (!editor.state.doc.eq(next)) editor.commands.setContent(next, { emitUpdate: false });
  }, [editor, parts]);

  useImperativeHandle(editorRef, () => ({
    insert(reference, range) {
      if (disabled || !editor || (range && !shortcutIsPresent(editor.view, range))) return false;
      return editor.chain().focus().insertContentAt(range ?? editor.state.selection, {
        type: token, attrs: metadataTokenAttrs(reference, token),
      }).run();
    },
    focus() { editor?.commands.focus(); },
  }), [editor, disabled]);

  return <MetadataTokenPreviews editor={editor} target={target} disabled={disabled}>
    <EditorContent editor={editor} />
  </MetadataTokenPreviews>;
}
