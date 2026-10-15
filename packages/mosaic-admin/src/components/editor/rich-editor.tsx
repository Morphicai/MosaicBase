"use client";
import { useInterfaceText, useInterfaceLocale } from "@/components/providers";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import { NodeSelection, Selection } from "@tiptap/pm/state";

/** 外部（如媒体选择器）驱动编辑器的最小接口。 */
export type RichEditorHandle = {
  /** 在光标处插入图片；从未点进过编辑器时插到末尾。只读或编辑器未就绪返回 false。 */
  insertImage: (image: { src: string; alt?: string }) => boolean;
  /** 把焦点还给编辑器（弹窗关闭后继续打字用）。 */
  focus: () => void;
};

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
}>(function RichEditor({ value, onChange, readOnly = false, placeholder, autofocus = false }, ref) {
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
    ],
    content: value || "",
    editable: !readOnly,
    autofocus: autofocus ? "end" : false,
    editorProps: {
      attributes: {
        class: "prose prose-sm max-w-none min-h-72 rounded-md border bg-background px-4 py-3 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring " + (readOnly ? "bg-muted/30 pointer-events-none" : ""),
        "aria-label": text("admin.ui.articleeditor"),
        lang: locale,
      },
      handlePaste(view, event) {
        if (readOnly) return false;
        return false; // 走默认；schema 自动过滤不支持节点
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
      // setImage 之后选区停在图片节点上（NodeSelection）：此时直接打字会把图片替换掉。
      // 记下图片之后的位置，补好落脚点后，把光标放到图片后面的文本位置。
      const selection = editor.state.selection;
      const afterImage = selection instanceof NodeSelection ? selection.to : null;
      // 图片是块节点：若落在文档最后，补一个空段落，否则光标没地方去、没法接着写。
      if (editor.state.doc.lastChild?.type.name === "image") editor.commands.insertContentAt(editor.state.doc.content.size, { type: "paragraph" });
      if (afterImage !== null) {
        const { state, view } = editor;
        view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(Math.min(afterImage, state.doc.content.size)), 1)));
      }
      return true;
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
    <div className="relative">
      <EditorContent editor={editor} />
      {editor.isEmpty && !readOnly && (
        <p className="pointer-events-none absolute left-4 top-3 text-sm text-muted-foreground/70">{placeholder ?? text("admin.ui.writeyourarticle")}</p>
      )}
    </div>
  );
});
