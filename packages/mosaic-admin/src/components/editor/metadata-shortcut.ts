import type { EditorView } from "@tiptap/pm/view";

export type MetadataShortcut = {
  range: { from: number; to: number };
  anchor: Element | { getBoundingClientRect: () => DOMRect };
};

const trigger = "{{";

/** Match typed opening braces at the caret. */
export function hasMetadataShortcut(before: string, input: string) {
  return input === trigger || (input === "{" && before.endsWith("{"));
}

export function typeMetadataShortcut(view: EditorView, from: number, to: number, input: string,
  open?: (shortcut: MetadataShortcut) => void) {
  if (!open || !view.editable || view.composing || from !== to || (input !== "{" && input !== trigger)) return false;
  const cursor = view.state.doc.resolve(from);
  const before = cursor.parent.textBetween(Math.max(0, cursor.parentOffset - 1), cursor.parentOffset, "", " ");
  if (!hasMetadataShortcut(before, input)) return false;
  const end = from + input.length;
  view.dispatch(view.state.tr.insertText(input, from, to).scrollIntoView());
  open({
    range: { from: end - trigger.length, to: end },
    anchor: {
      getBoundingClientRect() {
        const { left, top, bottom } = view.coordsAtPos(Math.min(end, view.state.doc.content.size));
        return new DOMRect(left, top, 0, bottom - top);
      },
    },
  });
  return true;
}

export function shortcutIsPresent(view: EditorView, range: MetadataShortcut["range"]) {
  return range.from >= 0 && range.to <= view.state.doc.content.size &&
    view.state.doc.textBetween(range.from, range.to, "", " ") === trigger;
}
