"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { Braces, Link2, Plus, Undo2, Unlink, X } from "lucide-react";
import type { ContentReferenceValue, MetadataReference, MetadataUrlValue } from "@mosaic-base/site-contract";
import { TextReferenceInput } from "@mosaic-base/site-kit/reference-input";
import { Popover } from "radix-ui";
import { MetadataPicker, MetadataPickerFields } from "@/components/editor/metadata-picker";
import { TranslationPickerFields } from "@/components/editor/translation-picker";
import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { LanguagePicker } from "@/components/language-picker";
import { hasMetadataShortcut, type MetadataShortcut } from "@/components/editor/metadata-shortcut";
import type { RichEditorHandle } from "@/components/editor/rich-editor";
import { MetadataFieldPreview, MetadataPreviewError } from "@/components/editor/metadata-preview";
import { MetadataIconButton, MetadataReferenceActions } from "@/components/editor/metadata-reference-actions";
import { TextReferenceEditor, type TextReferenceHandle } from "@/components/editor/text-reference-editor";
import { referenceLabel, type ReferenceTarget } from "@/lib/content-references";
import { useMetadataPreview } from "@/lib/metadata-references-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type ContentReferenceFieldProps = {
  target: ReferenceTarget;
  reference?: ContentReferenceValue;
  onReferenceChange: (next: ContentReferenceValue | undefined) => void;
  disabled?: boolean;
  directText?: string;
  multiline?: boolean;
  richEditor?: RefObject<RichEditorHandle | null>;
  menuActions?: (close: () => void) => ReactNode;
  children: ReactNode | ((actions: { onShortcut: (shortcut: MetadataShortcut) => void; onDropReference: () => void }) => ReactNode);
};

type Part = string | MetadataReference;
type Pick = { target: ReferenceTarget; initial?: MetadataReference; onPick: React.ComponentProps<typeof MetadataPicker>["onPick"] };

export function ContentTextInput({ value, onChange, id, placeholder, rows, ...props }:
  Omit<ContentReferenceFieldProps, "directText" | "children" | "multiline" | "richEditor"> & {
    value: string; onChange: (next: string) => void; id?: string; placeholder?: string; rows?: number;
  }) {
  const literal = {
    id, value, placeholder, disabled: props.disabled, maxLength: props.target.field.maxLength,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.currentTarget.value),
  };
  return <ContentReferenceField {...props} directText={value} multiline={rows !== undefined}>
    {rows === undefined ? <Input {...literal} /> : <Textarea {...literal} rows={rows} />}
  </ContentReferenceField>;
}

/** Public labels carry plain text as the fallback and share the content reference composer. */
export function PublicTextInput({ id, value, reference, onChange, locale, languages, disabled, required }: {
  id: string;
  value: string;
  reference?: Exclude<ContentReferenceValue, { kind: "url" }> | null;
  onChange: (value: string, reference: Exclude<ContentReferenceValue, { kind: "url" }> | null) => void;
  locale: string;
  languages?: string[];
  disabled?: boolean;
  required?: boolean;
}) {
  const zh = useInterfaceLocale() === "zh-CN";
  const [previewLanguage, setPreviewLanguage] = useState<string>();
  const [siteLanguages, setSiteLanguages] = useState<string[]>();
  useEffect(() => {
    if (languages) return;
    const abort = new AbortController();
    fetch("/api/site", { signal: abort.signal }).then(async response => {
      if (!response.ok) return;
      const { config } = await response.json();
      if (Array.isArray(config?.enabledLanguages)) setSiteLanguages(config.enabledLanguages);
    }).catch(() => {});
    return () => abort.abort();
  }, [languages]);
  const options = [...new Set([locale, ...(languages ?? siteLanguages ?? ["en-US", "zh-CN"])])];
  const currentLanguage = previewLanguage && options.includes(previewLanguage) ? previewLanguage : locale;
  return <div className="space-y-2">
    <TextReferenceInput value={{ text: value, reference: reference ?? null }} onChange={next => onChange(next.text, next.reference)}
      renderEditor={({ writeText, writeReference }) => <ContentTextInput id={id} value={value} onChange={writeText}
        disabled={disabled} reference={reference ?? undefined}
        target={{ path: id, field: { type: "text", required, maxLength: 100 }, locale: currentLanguage, languages: options, translations: true }}
        onReferenceChange={next => { if (next?.kind !== "url") writeReference(next ?? null); }}
      />} />
    {reference && options.length > 1 && <div className="max-w-44">
      <LanguagePicker label={zh ? "预览语言" : "Preview language"} tags={options} value={currentLanguage}
        disabled={disabled} onChange={setPreviewLanguage} />
    </div>}
  </div>;
}

function UrlParts({ value, target, disabled, onChange, open }: {
  value: MetadataUrlValue; target: ReferenceTarget; disabled: boolean;
  onChange: (next: MetadataUrlValue) => void; open: (pick: Pick) => void;
}) {
  const t = useInterfaceText();
  // Keep unfinished row names in the editor, since an empty name is not a URL parameter.
  const [pendingKey, setPendingKey] = useState("");
  const path = value.path ?? [];
  const query = value.query ?? {};
  function editPath(index: number, item: Part) {
    onChange({ ...value, path: path.map((entry, position) => position === index ? item : entry) });
  }
  function editQuery(key: string, item: Part) { onChange({ ...value, query: { ...query, [key]: item } }); }
  function entry(item: Part, label: string, change: (next: Part) => void, remove: () => void) {
    const fragment = { ...target, field: { type: "text", required: true } } as const;
    const choose = () => open({ target: fragment, initial: typeof item === "string" ? undefined : item, onPick: change });
    return <div className="flex min-w-0 items-center gap-1.5">
      {typeof item === "string" ? <Input aria-label={label} dir="auto" value={item} onChange={event => change(event.target.value)} disabled={disabled} /> :
        <UrlReference value={item} target={fragment} disabled={disabled} onReplace={choose} onRemove={() => change("")} />}
      {!disabled && <>
        {typeof item === "string" && <MetadataIconButton label={t("admin.content.reference.title")} onClick={choose}><Braces /></MetadataIconButton>}
        <MetadataIconButton label={t("admin.content.builder.remove")} onClick={remove}><X /></MetadataIconButton>
      </>}
    </div>;
  }
  return <div className="space-y-3 rounded-md border p-3">
    <label className="block space-y-1 text-sm">
      {t("admin.content.reference.base")}
      <Input value={value.base} onChange={event => onChange({ ...value, base: event.target.value })} disabled={disabled} />
    </label>
    <div className="space-y-2">
      {path.map((item, index) => <div key={index}>{entry(item, t("admin.content.reference.path"), next => editPath(index, next), () => onChange({ ...value, path: path.filter((_, position) => position !== index) }))}</div>)}
      {!disabled && <Button type="button" variant="outline" size="sm" onClick={() => onChange({ ...value, path: [...path, ""] })}><Plus />{t("admin.content.reference.path")}</Button>}
    </div>
    <div className="space-y-2">
      {Object.entries(query).map(([key, item]) => <div key={key} className="space-y-1">
        <Label className="block break-all">{key}</Label>
        {entry(item, key, next => editQuery(key, next), () => onChange({ ...value, query: Object.fromEntries(Object.entries(query).filter(([name]) => name !== key)) }))}
      </div>)}
      {!disabled && <div className="flex min-w-0 items-center gap-1.5">
        <Input aria-label={t("admin.content.reference.parameter")} value={pendingKey} onChange={event => setPendingKey(event.target.value)} placeholder={t("admin.content.reference.parameter")} onKeyDown={event => {
          if (event.key === "Enter") event.preventDefault();
        }} />
        <Button type="button" size="icon" variant="outline" aria-label={t("admin.content.reference.addparameter")} disabled={!pendingKey.trim() || Object.hasOwn(query, pendingKey.trim())} onClick={() => {
          editQuery(pendingKey.trim(), ""); setPendingKey("");
        }}><Plus /></Button>
      </div>}
    </div>
  </div>;
}

function UrlReference({ value, target, disabled, onReplace, onRemove }: {
  value: MetadataReference; target: ReferenceTarget; disabled: boolean; onReplace: () => void; onRemove: () => void;
}) {
  const preview = useMetadataPreview(target, value);
  return <div className="metadata-reference metadata-reference-field min-w-0 flex-1 rounded-md border bg-muted/30 px-3 py-2" title={referenceLabel(value)}>
    <MetadataFieldPreview preview={preview} />
    {!disabled && <MetadataReferenceActions onReplace={onReplace} onRemove={onRemove} />}
  </div>;
}

type Menu = { mode: "inline" | "field" | "actions"; shortcut?: MetadataShortcut };

export function ContentReferenceField({ target, reference, onReferenceChange, disabled = false, directText, multiline, richEditor, menuActions, children }: ContentReferenceFieldProps) {
  const t = useInterfaceText();
  const zh = useInterfaceLocale() === "zh-CN";
  const referenceTitle = target.translations ? (zh ? "插入引用" : "Insert reference") : t("admin.content.reference.title");
  const [picker, setPicker] = useState<Pick>();
  const [menu, setMenu] = useState<Menu>();
  const [source, setSource] = useState<"metadata" | "translation">("metadata");
  const [textTarget, setTextTarget] = useState<{ label: string; selection?: { from: number; to: number } }>();
  const frame = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const directControl = useRef<HTMLDivElement>(null);
  const lastFocusedInput = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const composer = useRef<TextReferenceHandle>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const restoreEditorFocus = useRef(false);
  const [undo, setUndo] = useState<{ value: ContentReferenceValue | undefined }>();
  const preview = useMetadataPreview(target, reference);
  const plain = target.field.type === "text" && directText !== undefined && (!reference || reference.kind === "text");
  const inlineAvailable = plain || (!reference && !!richEditor);
  const insertingInline = !disabled && menu?.mode === "inline" && inlineAvailable;
  const canTranslate = target.translations === true && target.field.type === "text" && (menu?.mode !== "inline" || plain);
  const composed = reference?.kind === "text" || (plain && insertingInline);
  const hasMenu = !disabled && (inlineAvailable || reference?.kind !== "ref" || !!undo);
  const select = (next: Pick) => { trigger.current = document.activeElement as HTMLElement; setPicker(next); };

  function replace(next: ContentReferenceValue | undefined) {
    setUndo({ value: reference });
    setMenu(undefined);
    onReferenceChange(next);
  }

  function rememberTextInput(input?: HTMLInputElement | HTMLTextAreaElement | null) {
    const label = input?.getAttribute("aria-label") || input?.labels?.[0]?.textContent?.trim() || t("admin.content.reference.text");
    const start = input === lastFocusedInput.current ? input?.selectionStart : undefined;
    const end = input === lastFocusedInput.current ? input?.selectionEnd : undefined;
    setTextTarget({ label, ...(start != null && end != null && { selection: { from: start, to: end } }) });
  }

  function openShortcut(shortcut: MetadataShortcut) {
    if (disabled || !inlineAvailable) return;
    restoreEditorFocus.current = false;
    setMenu({ mode: "inline", shortcut });
  }

  function nativeShortcut(event: FormEvent<HTMLDivElement>) {
    if (!plain || reference || disabled || !frame.current || !(event.nativeEvent instanceof InputEvent)) return;
    const { inputType, data, isComposing } = event.nativeEvent;
    const input = event.target;
    if (inputType !== "insertText" || isComposing || !data || input !== lastFocusedInput.current ||
      !(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
    const end = input.selectionEnd;
    if (end === null || end < 2 || !hasMetadataShortcut(input.value.slice(0, end - data.length), data)) return;
    rememberTextInput(input);
    openShortcut({ range: { from: end - 1, to: end + 1 }, anchor: frame.current });
  }

  function openMenu(open: boolean) {
    if (!open) { setMenu(undefined); return; }
    restoreEditorFocus.current = false;
    if (plain && !reference) rememberTextInput(directControl.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea"));
    setMenu({ mode: inlineAvailable ? "inline" : reference ? "actions" : "field" });
  }

  function closeMenu() {
    setMenu(undefined);
  }

  function focusSearch() { popup.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus(); }

  function closeWithFocus() {
    restoreEditorFocus.current = true;
    setMenu(undefined);
  }

  return <Popover.Root open={hasMenu && !!menu} onOpenChange={openMenu}>
    <div ref={frame} data-content-reference-path={target.path} className="metadata-field relative">
      {!reference && !composed && <div ref={directControl} onChange={nativeShortcut} onFocusCapture={event => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) lastFocusedInput.current = event.target;
      }}>{typeof children === "function" ? children({ onShortcut: openShortcut, onDropReference: closeMenu }) : children}</div>}
      {composed && <TextReferenceEditor key={target.path} editorRef={composer} target={target}
        parts={reference?.kind === "text" ? reference.parts : [directText ?? ""]}
        label={textTarget?.label ?? t("admin.content.reference.text")} initialSelection={textTarget?.selection}
        multiline={multiline} disabled={disabled} onShortcut={openShortcut} onDropReference={closeMenu}
        onChange={parts => onReferenceChange({ kind: "text", parts })} />}
      {reference?.kind === "url" && <UrlParts value={reference} target={target} disabled={disabled} onChange={onReferenceChange} open={select} />}
      {reference && !composed && <div className="metadata-reference metadata-reference-field rounded-md border bg-muted/30 px-3 py-2"
        title={reference.kind === "ref" ? referenceLabel(reference) : undefined}>
        <MetadataFieldPreview preview={preview} richText={target.field.type === "richText"} />
        {!disabled && reference.kind === "ref" && <MetadataReferenceActions
          onReplace={() => select({ target, initial: reference, onPick: replace })}
          onRemove={() => replace(undefined)} />}
      </div>}
      {composed && preview.failed && <div className="mt-2"><MetadataPreviewError retry={preview.retry} /></div>}
      {composed && target.translations && preview.language && preview.language !== target.locale &&
        <p className="mt-1 text-xs text-muted-foreground" role="status">
          {zh ? "当前文案语言" : "Displayed language"} · {preview.language}
        </p>}
      {menu?.shortcut && <Popover.Anchor virtualRef={{ current: menu.shortcut.anchor }} />}
      {hasMenu && <span className="metadata-field-menu-trigger">
        <Popover.Trigger asChild>
          <MetadataIconButton variant={menu ? "secondary" : "ghost"} label={referenceTitle}>
            <Braces />
          </MetadataIconButton>
        </Popover.Trigger>
      </span>}
    </div>
    {menu && <Popover.Portal>
      <Popover.Content ref={popup} aria-label={referenceTitle}
        align={menu.shortcut ? "start" : "end"} sideOffset={6} collisionPadding={12}
        className="z-[60] max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[var(--radix-popover-content-available-width)] space-y-2.5 overflow-y-auto overscroll-contain rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
        onOpenAutoFocus={event => {
          if (popup.current?.querySelector('input[type="search"]')) { event.preventDefault(); focusSearch(); }
        }}
        onEscapeKeyDown={() => { restoreEditorFocus.current = true; }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (!restoreEditorFocus.current) return;
          restoreEditorFocus.current = false;
          requestAnimationFrame(() => {
            if (composer.current) { composer.current.focus(); return; }
            if (richEditor?.current) { richEditor.current.focus(); return; }
            const input = directControl.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
            input?.focus();
            if (textTarget?.selection && input?.selectionStart != null) input.setSelectionRange(textTarget.selection.from, textTarget.selection.to);
          });
        }}>
        {(!menu.shortcut && (inlineAvailable || reference || undo || menuActions || target.field.type === "link")) &&
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
            {inlineAvailable && !reference && <>
              <Button type="button" variant={insertingInline ? "secondary" : "ghost"} size="xs" onClick={() => {
                setMenu({ mode: "inline" }); requestAnimationFrame(focusSearch);
              }}>{target.translations ? (zh ? "在文字中插入" : "Insert into text") : t("admin.content.reference.inline")}</Button>
              <Button type="button" variant={menu.mode === "field" ? "secondary" : "ghost"} size="xs" onClick={() => {
                setMenu({ mode: "field" }); requestAnimationFrame(focusSearch);
              }}>{t("admin.content.reference.whole")}</Button>
            </>}
            {target.field.type === "link" && !reference && <MetadataIconButton label={t("admin.content.reference.url")}
              onClick={() => replace({ kind: "url", base: directText || "/" })}><Link2 /></MetadataIconButton>}
            {reference && reference.kind !== "ref" && <MetadataIconButton label={t("admin.content.reference.direct")}
              onClick={() => replace(undefined)}><Unlink /></MetadataIconButton>}
            {undo && <MetadataIconButton label={t("admin.content.reference.undo")} onClick={() => {
              onReferenceChange(undo.value); setUndo(undefined); setMenu(undefined);
            }}><Undo2 /></MetadataIconButton>}
            {!reference && menuActions?.(closeMenu)}
          </div>}
        {menu.mode !== "actions" && canTranslate && <div className="flex gap-1">
          <Button type="button" variant={source === "metadata" ? "secondary" : "ghost"} size="xs"
            aria-pressed={source === "metadata"} onClick={() => setSource("metadata")}>{zh ? "元数据" : "Metadata"}</Button>
          <Button type="button" variant={source === "translation" ? "secondary" : "ghost"} size="xs"
            aria-pressed={source === "translation"} onClick={() => setSource("translation")}>{zh ? "翻译" : "Translations"}</Button>
        </div>}
        {menu.mode !== "actions" && canTranslate && source === "translation" && <TranslationPickerFields target={target} onPick={value => {
          if (!insertingInline) { replace({ kind: "text", parts: [value] }); return; }
          if (composer.current?.insert(value, menu.shortcut?.range)) closeWithFocus();
        }} />}
        {menu.mode !== "actions" && (!canTranslate || source === "metadata") && <MetadataPickerFields key={menu.mode} inline={insertingInline} shortcut={!!menu.shortcut} floating
          target={insertingInline ? { ...target, field: { type: "text" } } : target} includeImage={insertingInline && !!richEditor}
          onOpenChange={open => { if (!open) closeWithFocus(); }}
          onPick={(source, type) => {
            if (!insertingInline) { replace(source); return; }
            if (plain) composer.current?.insert(source, menu.shortcut?.range);
            else richEditor?.current?.insertMetadata(source, type === "image", menu.shortcut?.range);
          }} />}
      </Popover.Content>
    </Popover.Portal>}
    {picker && <MetadataPicker open onOpenChange={open => { if (!open) setPicker(undefined); }} target={picker.target} initial={picker.initial} onPick={picker.onPick}
      returnFocus={() => { if (trigger.current?.isConnected) trigger.current.focus(); }} />}
  </Popover.Root>;
}
