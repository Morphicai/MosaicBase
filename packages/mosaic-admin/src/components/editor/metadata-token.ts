import { Node, ReactNodeViewRenderer } from "@tiptap/react";
import { MetadataTokenView } from "@/components/editor/metadata-token-view";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { dropPoint } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import type { MetadataReference } from "@mosaic-base/site-contract";
import { isMetadataReference, METADATA_DRAG_TYPE } from "@/lib/content-references";

export function dropMetadata(view: EditorView, event: DragEvent, nodeFor: (reference: MetadataReference, image: boolean) => ProseMirrorNode | undefined,
  onInsert?: () => void) {
  if (!event.dataTransfer?.types.includes(METADATA_DRAG_TYPE)) return false;
  event.preventDefault();
  if (!view.editable) return true;
  let data: { reference?: unknown; image?: unknown };
  try {
    data = JSON.parse(event.dataTransfer.getData(METADATA_DRAG_TYPE));
  } catch {
    return true;
  }
  if (!data || !isMetadataReference(data.reference)) return true;
  const location = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const node = nodeFor(data.reference, data.image === true);
  if (!location || !node) return true;
  const { state } = view;
  const position = dropPoint(state.doc, location.pos, new Slice(Fragment.from(node), 0, 0));
  if (position === null) return true;
  const transaction = state.tr.replaceRangeWith(position, position, node);
  if (!transaction.docChanged) return true;
  transaction.setSelection(Selection.near(transaction.doc.resolve(transaction.mapping.map(position, 1))));
  view.focus();
  view.dispatch(transaction.scrollIntoView());
  onInsert?.();
  return true;
}

export function metadataTokenNode(name: string, attribute: string, image = false) {
  const tag = image ? "img" : "span";
  return Node.create({
    name,
    group: image ? "block" : "inline",
    inline: !image,
    atom: true,
    draggable: true,
    addAttributes() {
      return {
        marker: { default: "", parseHTML: element => element.getAttribute(attribute), rendered: false },
        label: { default: "", parseHTML: element => element.getAttribute("alt") || element.textContent || "", rendered: false },
      };
    },
    addNodeView() { return ReactNodeViewRenderer(MetadataTokenView, { as: image ? "div" : "span" }); },
    parseHTML() { return [{ tag: `${tag}[${attribute}]` }]; },
    renderHTML({ node }) {
      const { marker, label } = node.attrs;
      const attrs = { [attribute]: marker, class: "metadata-inline-reference", title: label, contenteditable: "false" };
      return image ? ["img", { ...attrs, alt: label }] : ["span", attrs, label];
    },
  });
}
