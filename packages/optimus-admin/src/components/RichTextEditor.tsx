"use client";
import { useEffect, useRef } from "react";
import type Quill from "quill";
import { useAdminLanguage } from "../lib/i18n/client";

export default function RichTextEditor({
    initialHtml,
    disabled,
    onChange,
    onReady,
}: {
    initialHtml: string;
    disabled?: boolean;
    onChange: (html: string) => void;
    onReady: (insertImage: (url: string, alt?: string) => void) => void;
}) {
    const { t } = useAdminLanguage();
    const container = useRef<HTMLDivElement>(null);
    const current = useRef<Quill>(undefined);
    const blocked = useRef(disabled);
    blocked.current = disabled;
    useEffect(() => {
        current.current?.enable(!disabled);
    }, [disabled]);
    const change = useRef(onChange);
    change.current = onChange;
    const ready = useRef(onReady);
    ready.current = onReady;
    useEffect(() => {
        let disposed = false;
        let editor: Quill | undefined;
        const node = container.current!;
        void import("quill").then(({ default: QuillEditor }) => {
            if (disposed) return;
            const host = document.createElement("div");
            node.append(host);
            editor = new QuillEditor(host, {
                theme: "snow",
                placeholder: t("editor.placeholder.body"),
                modules: {
                    toolbar: [
                        [{ header: [1, 2, 3, false] }],
                        ["bold", "italic", "underline"],
                        [{ list: "ordered" }, { list: "bullet" }],
                        ["blockquote", "code-block", "link"],
                        ["clean"],
                    ],
                },
            });
            editor.clipboard.dangerouslyPasteHTML(initialHtml, "silent");
            editor.root.setAttribute("role", "textbox");
            editor.root.setAttribute("aria-label", t("editor.aria.body"));
            editor.root.setAttribute("aria-multiline", "true");
            current.current = editor;
            editor.enable(!blocked.current);
            editor.on("text-change", () =>
                change.current(editor!.getSemanticHTML()),
            );
            ready.current((url, alt = "") => {
                if (!editor || disposed) return;
                const range = editor.getSelection(true);
                const index = range?.index ?? editor.getLength() - 1;
                editor.insertEmbed(index, "image", url, "user");
                editor.formatText(index, 1, "alt", alt, "user");
            });
        });
        return () => {
            disposed = true;
            editor?.off("text-change");
            current.current = undefined;
            node.replaceChildren();
        };
    }, [initialHtml]);
    return <div className="rich-editor" ref={container} />;
}
