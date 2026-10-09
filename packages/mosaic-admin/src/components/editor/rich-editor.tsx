"use client";
import { useEffect, useRef } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";

/**
 * 受控富文本编辑器（M2）。
 * schema = StarterKit（标题/段落/加粗/斜体/列表/分隔线/历史）+ Link + Image。
 * onChange 输出与 Portal 渲染可复现的 HTML（受控序列化）。
 * 粘贴时 schema 白名单自动过滤不支持的 node/mark。
 * readOnly 由调用方按查看预览模式设置。
 */
export function RichEditor({ value, onChange, readOnly = false, placeholder = "输入正文…", autofocus = false }: {
  value: string;
  onChange?: (html: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  autofocus?: boolean;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      Link.configure({ openOnClick: false, autolink: true }),
      Image.configure({ inline: false, allowBase64: false }),
    ],
    content: value || "",
    editable: !readOnly,
    autofocus: autofocus ? "end" : false,
    editorProps: {
      attributes: {
        class: "prose prose-sm max-w-none min-h-72 rounded-md border bg-background px-4 py-3 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring " + (readOnly ? "bg-muted/30 pointer-events-none" : ""),
        "aria-label": "正文编辑器",
      },
      handlePaste(view, event) {
        if (readOnly) return false;
        return false; // 走默认；schema 自动过滤不支持节点
      },
    },
    onUpdate({ editor }) {
      onChange?.(editor.getHTML());
    },
  });

  // 外部值变化时回填（加载已有文章 / 撤销）
  const lastExternal = useRef(value);
  useEffect(() => {
    if (!editor || value === lastExternal.current) return;
    lastExternal.current = value;
    const current = editor.getHTML();
    if (current !== value) editor.commands.setContent(value || "", { emitUpdate: false });
  }, [editor, value]);

  useEditorState({ editor, selector: ctx => ctx.editor ? ctx.editor.isEmpty : true });

  if (!editor) return <div className="min-h-72 rounded-md border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">正加载编辑器…</div>;

  return (
    <div className="relative">
      <EditorContent editor={editor} />
      {editor.isEmpty && !readOnly && (
        <p className="pointer-events-none absolute left-4 top-3 text-sm text-muted-foreground/70">{placeholder}</p>
      )}
    </div>
  );
}
