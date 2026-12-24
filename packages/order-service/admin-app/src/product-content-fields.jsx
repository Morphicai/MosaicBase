import { useEffect, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { ContentFieldOrder, ContentGallery, ContentRichText, moveContentItem } from "../../../content-ui/src";
import { Button } from "@mosaic-admin/ui/button";
import { Choice } from "./workspace-ui";

export function ProductRichText({ name, initial, t, label, id, "aria-describedby": describedBy, "aria-invalid": invalid }) {
  const [html, setHtml] = useState(typeof initial === "string" ? initial : "");
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false } })],
    content: html,
    editorProps: { attributes: {
      id,
      class: "rich-text-content min-h-32 rounded-md border bg-background px-3 py-2 outline-none focus-visible:ring-2",
      role: "textbox",
      "aria-multiline": "true",
      "aria-label": label,
      ...(invalid && { "aria-invalid": "true" }),
      ...(describedBy && { "aria-describedby": describedBy }),
    } },
    onUpdate: ({ editor: current }) => setHtml(current.isEmpty ? "" : current.getHTML()),
  });
  useEffect(() => {
    if (invalid) editor?.commands.focus();
  }, [editor, invalid]);
  return <ContentRichText chain={editor ? () => editor.chain() : undefined} labels={{
    bold: t("加粗", "Bold"), italic: t("斜体", "Italic"), list: t("项目列表", "Bullet list"),
  }}>
    <EditorContent editor={editor} />
    <input type="hidden" name={name} value={html} />
  </ContentRichText>;
}

function referenceKey(ref) {
  return ref.group + "/" + ref.field;
}

export function ProductGallery({ name, initial, t, label, id, load, ...fieldAttributes }) {
  const [items, setItems] = useState(Array.isArray(initial) ? initial : []);
  const [options, setOptions] = useState(null);
  const [failed, setFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!picking && !items.length) return;
    let active = true;
    setFailed(false);
    load().then(groups => {
      if (active) setOptions(groups.flatMap(group => Object.entries(group.fields)
        .filter(([, entry]) => group.scope === "shared" && entry.type === "image" && entry.value?.url?.startsWith("/api/proxy/file/"))
        .map(([field, entry]) => ({ field, group: group.key, name: entry.value.name || field, url: entry.value.url }))));
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [load, picking, items.length, attempt]);

  const available = (options ?? []).filter(option => !items.some(ref => referenceKey(ref) === referenceKey(option)));
  return <div id={id} role="group" aria-label={label} tabIndex={-1} {...fieldAttributes} className="grid gap-2">
    <input type="hidden" name={name} value={JSON.stringify(items)} />
    <ContentGallery items={items} itemKey={referenceKey} render={(ref, index) => {
        const preview = options?.find(option => referenceKey(ref) === referenceKey(option));
        return <>
          <div className="flex min-w-0 items-center gap-2">
            {preview && <img src={preview.url} alt="" className="size-10 rounded object-contain" />}
            <span className="break-all text-sm">{preview?.name ?? referenceKey(ref)}</span>
          </div>
          <ContentFieldOrder index={index} length={items.length} labels={{
            up: t("上移图片", "Move image up"), down: t("下移图片", "Move image down"), remove: t("移除图片", "Remove image"),
          }} onMove={direction => setItems(current => moveContentItem(current, index, direction))}
          onRemove={() => setItems(current => current.filter((_, position) => position !== index))} />
        </>;
    }} />
    {failed && <div role="alert">
      {t("无法加载共享图片", "Could not load shared images")}
      <Button type="button" variant="ghost" onClick={() => setAttempt(value => value + 1)}>{t("重试", "Retry")}</Button>
    </div>}
    {picking && !failed ? <Choice value="" label={t("选择共享图片", "Choose shared image")}
      disabled={!available.length || items.length >= 12}
      placeholder={options ? t("选择共享图片", "Choose shared image") : t("正在加载", "Loading")}
      options={available.map(option => ({ value: referenceKey(option), label: option.name + " · " + referenceKey(option) }))}
      onValueChange={value => {
        const selected = available.find(option => referenceKey(option) === value);
        if (selected) setItems(current => [...current, { scope: "shared", group: selected.group, field: selected.field }]);
        setPicking(false);
      }} /> :
      <Button type="button" variant="outline" className="justify-self-start" disabled={items.length >= 12} onClick={() => setPicking(true)}>
        {t("添加共享图片", "Add shared image")}
      </Button>}
  </div>;
}
