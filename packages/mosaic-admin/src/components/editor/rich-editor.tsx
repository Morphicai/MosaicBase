"use client";
import { ContentRichText } from "../../../../content-ui/src";
import { useInterfaceText, useInterfaceLocale } from "@/components/providers";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import type { MetadataReference } from "@mosaic-base/site-contract";
import { typeMetadataShortcut, shortcutIsPresent, type MetadataShortcut } from "@/components/editor/metadata-shortcut";
import { dropMetadata, metadataTokenNode } from "@/components/editor/metadata-token";
import { MetadataTokenPreviews, metadataTokenAttrs, richImageMetadataNode as imageToken, richTextMetadataNode as textToken } from "@/components/editor/metadata-token-view";
import type { ReferenceTarget } from "@/lib/content-references";

/** 外部（如媒体选择器）驱动编辑器的最小接口。 */
export type RichEditorHandle = {
  /** 在光标处插入图片；从未点进过编辑器时插到末尾。只读或编辑器未就绪返回 false。 */
  insertImage: (image: { src: string; alt?: string }) => boolean;
  insertMetadata: (reference: MetadataReference, image: boolean, range?: MetadataShortcut["range"]) => boolean;
  /** 把焦点还给编辑器（弹窗关闭后继续打字用）。 */
  focus: () => void;
};

const metadataAttribute = "data-mosaic-metadata";

function continueAfterImage(editor: Editor, nodeName: "image" | "metadataImage") {
  const selection = editor.state.selection;
  const afterImage = selection instanceof NodeSelection ? selection.to : null;
  if (editor.state.doc.lastChild?.type.name === nodeName) editor.commands.insertContentAt(editor.state.doc.content.size, { type: "paragraph" });
  if (afterImage !== null) {
    const { state, view } = editor;
    view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(Math.min(afterImage, state.doc.content.size)), 1)));
  }
}

/**
 * 受控富文本编辑器（M2）。
 * schema = StarterKit（标题/段落/加粗/斜体/列表/分隔线/历史）+ Link + Image。
 * onChange 输出与 Portal 渲染可复现的 HTML（受控序列化）。
 * 粘贴时 schema 白名单自动过滤不支持的 node/mark。
 * readOnly 由调用方按查看预览模式设置。
 */
export const RichEditor = forwardRef<RichEditorHandle, {
  value: string;
  onChange?: (html: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  autofocus?: boolean;
  metadataTarget?: ReferenceTarget;
  onMetadataShortcut?: (shortcut: MetadataShortcut) => void;
  onDropReference?: () => void;
}>(function RichEditor({ value, onChange, readOnly = false, placeholder, autofocus = false, metadataTarget, onMetadataShortcut, onDropReference }, ref) {
  const text = useInterfaceText();
  const locale = useInterfaceLocale();
  // 用户是否真的在编辑器里放过光标。没点过时 ProseMirror 的选区在文档开头，
  // 把图插到那里不是用户想要的，改插到末尾。
  const touched = useRef(false);
  const editor = useEditor({
    // 页面由服务端渲染，编辑器只在客户端挂载后创建。这正是默认行为，写明它是为了去掉 Tiptap 的提示。
    immediatelyRender: false,
    extensions: [
      // StarterKit 已自带 Link；下面单独配置了 Link（不在点击时跳转、自动识别链接），所以这里关掉自带的，
      // 否则同名扩展注册两次，Tiptap 会在控制台警告并让 Next 开发浮层一直显示 Issue。
      StarterKit.configure({ heading: { levels: [2, 3] }, link: false }),
      Link.configure({ openOnClick: false, autolink: true }),
      Image.configure({ inline: false, allowBase64: false }),
      metadataTokenNode(textToken, metadataAttribute),
      metadataTokenNode(imageToken, metadataAttribute, true),
    ],
    content: value || "",
    editable: !readOnly,
    autofocus: autofocus ? "end" : false,
    editorProps: {
      attributes: {
        class: "rich-text-content min-h-72 rounded-md border bg-background px-4 py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring " + (readOnly ? "bg-muted/30 pointer-events-none" : ""),
        "aria-label": text("admin.ui.articleeditor"),
        lang: locale,
      },
      handleTextInput(view, from, to, input) {
        return typeMetadataShortcut(view, from, to, input, onMetadataShortcut);
      },
      handleDrop(view, event) {
        return dropMetadata(view, event, (reference, image) => reference.scope === "shared"
          ? view.state.schema.nodes[image ? imageToken : textToken].create(metadataTokenAttrs(reference, image ? imageToken : textToken))
          : undefined, onDropReference);
      },
    },
    onFocus() { touched.current = true; },
    onUpdate({ editor }) {
      onChange?.(editor.getHTML());
    },
  });

  useEffect(() => { editor?.setEditable(!readOnly, false); }, [editor, readOnly]);

  useImperativeHandle(ref, () => ({
    insertImage({ src, alt }) {
      if (!editor || readOnly) return false;
      const chain = editor.chain();
      (touched.current ? chain.focus() : chain.focus("end")).setImage({ src, alt: alt || "" }).run();
      continueAfterImage(editor, "image");
      return true;
    },
    insertMetadata(reference, image, range) {
      if (!editor || readOnly || reference.scope !== "shared" || (range && !shortcutIsPresent(editor.view, range))) return false;
      const chain = editor.chain();
      const node = { type: image ? imageToken : textToken, attrs: metadataTokenAttrs(reference, image ? imageToken : textToken) };
      const inserted = range
        ? chain.focus().insertContentAt(range, node).run()
        : (touched.current ? chain.focus() : chain.focus("end")).insertContent(node).run();
      if (inserted && image) continueAfterImage(editor, "metadataImage");
      return inserted;
    },
    focus() { editor?.commands.focus(); },
  }), [editor, readOnly]);

  // 外部值变化时回填（加载已有文章 / 撤销）
  const lastExternal = useRef(value);
  useEffect(() => {
    if (!editor || value === lastExternal.current) return;
    lastExternal.current = value;
    const current = editor.getHTML();
    if (current !== value) editor.commands.setContent(value || "", { emitUpdate: false });
  }, [editor, value]);

  useEditorState({ editor, selector: ctx => ctx.editor ? ctx.editor.isEmpty : true });

  if (!editor) return <div className="min-h-72 rounded-md border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">{text("admin.ui.loadingeditor")}</div>;

  return (
    <ContentRichText chain={readOnly ? undefined : () => editor.chain()} labels={locale.startsWith("zh")
      ? { bold: "加粗", italic: "斜体", list: "项目列表" }
      : { bold: "Bold", italic: "Italic", list: "Bullet list" }}>
    <div className="relative">
      <MetadataTokenPreviews editor={editor} target={metadataTarget} disabled={readOnly}>
        <EditorContent editor={editor} />
      </MetadataTokenPreviews>
      {editor.isEmpty && !readOnly && (
        <p className="pointer-events-none absolute left-4 top-3 text-sm text-muted-foreground/70">{placeholder ?? text("admin.ui.writeyourarticle")}</p>
      )}
    </div>
    </ContentRichText>
  );
});
