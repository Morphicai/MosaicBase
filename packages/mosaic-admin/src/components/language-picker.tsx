"use client";

import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { ChevronDown, Plus, Search } from "lucide-react";
import { Popover } from "radix-ui";
import { canonicalLanguageTag } from "@mosaic-base/site-contract";
import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/components/ui/utils";

const commonTags = [
  "af", "am", "ar", "az", "be", "bg", "bn", "bs", "ca", "cs", "cy", "da", "de", "el", "en", "en-AU",
  "en-CA", "en-GB", "en-IN", "en-US", "es", "es-419", "es-ES", "es-MX", "et", "eu", "fa", "fi", "fil",
  "fr", "fr-CA", "fr-FR", "ga", "gl", "gu", "he", "hi", "hr", "hu", "hy", "id", "is", "it",
  "ja", "ja-JP", "ka", "kk", "km", "kn", "ko", "ko-KR", "lo", "lt", "lv", "mk", "ml", "mn",
  "mr", "ms", "my", "nb", "ne", "nl", "nn", "pa", "pl", "pt", "pt-BR", "pt-PT", "ro", "ru",
  "si", "sk", "sl", "sq", "sr-Cyrl", "sr-Latn", "sv", "sw", "ta", "te", "th", "tr", "uk", "ur",
  "uz", "vi", "zh-CN", "zh-HK", "zh-TW", "zu",
];

const fold = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function languageName(tag: string, locale: string): string {
  try { return new Intl.DisplayNames(locale, { type: "language", fallback: "none" }).of(tag) ?? tag; }
  catch { return tag; }
}

type LanguagePickerProps = {
  id?: string;
  label: string;
  enabled?: readonly string[];
  defaultLanguage?: string;
  errorLanguages?: readonly string[];
  disabled?: boolean;
  onChange: (tag: string) => void;
} & ({ tags: readonly string[]; value: string; exclude?: never } | { tags?: never; value?: never; exclude: readonly string[] });

export function LanguagePicker({ id, label, tags, value: current, exclude, enabled, defaultLanguage, errorLanguages, disabled, onChange }: LanguagePickerProps) {
  const text = useInterfaceText();
  const locale = useInterfaceLocale();
  const popupId = useId();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState("");
  const [highlighted, setHighlighted] = useState(-1);
  const [submitted, setSubmitted] = useState(false);
  const adding = tags === undefined;
  const excludedTags = new Set(exclude?.map(canonicalLanguageTag));
  const enabledTags = enabled && new Set(enabled.map(canonicalLanguageTag));
  const options = useMemo(() => {
    const collator = new Intl.Collator(locale);
    const entries = new Map<string, string>();
    for (const tag of tags ?? commonTags) {
      const key = canonicalLanguageTag(tag) ?? tag;
      if (!entries.has(key) || tag === current) entries.set(key, tag);
    }
    return [...entries.values()].map(tag => {
      const name = languageName(tag, locale);
      return { tag, name, search: fold([tag, name, languageName(tag, "en"), languageName(tag, tag)].join(" ")) };
    }).sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.tag, b.tag));
  }, [tags, locale, current]);
  const query = fold(value.trim());
  const filtered = options.filter(option => !excludedTags.has(canonicalLanguageTag(option.tag)) && option.search.includes(query));
  const selected = filtered[highlighted];
  const customTag = custom ? canonicalLanguageTag(value) : undefined;
  const customError = submitted && (!customTag ? "admin.site.languageinvalid"
    : excludedTags.has(customTag) ? "admin.site.languagealreadyenabled" : "");

  function status(tag: string) {
    if (enabledTags && !enabledTags.has(canonicalLanguageTag(tag))) return text("admin.site.languageinactive");
    if (tag === defaultLanguage) return text("admin.content.editor.default");
    return "";
  }

  function reset(nextCustom = false) {
    setCustom(nextCustom);
    setValue("");
    setHighlighted(-1);
    setSubmitted(false);
  }

  function choose(tag: string) {
    if (disabled || excludedTags.has(canonicalLanguageTag(tag))) return;
    onChange(tag);
    setOpen(false);
    reset();
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (selected || filtered.length === 1)) {
      event.preventDefault();
      choose((selected ?? filtered[0]).tag);
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && filtered.length) {
      event.preventDefault();
      const next = event.key === "ArrowDown"
        ? Math.min(highlighted + 1, filtered.length - 1)
        : highlighted < 0 ? filtered.length - 1 : Math.max(highlighted - 1, 0);
      setHighlighted(next);
      document.getElementById(`${popupId}-option-${next}`)?.scrollIntoView({ block: "nearest" });
    }
  }

  return (
    <Popover.Root open={open && !disabled} onOpenChange={next => { setOpen(next); reset(); }}>
      <Popover.Trigger asChild>
        <Button id={id} type="button" variant="outline" disabled={disabled} aria-label={label} aria-describedby={current ? `${popupId}-value` : undefined}
          className={cn(!adding && "w-full justify-between")}>
          {adding ? <><Plus aria-hidden="true" />{label}</> : (
            <span className="truncate" id={`${popupId}-value`}>
              {current ? [...new Set([languageName(current, locale), current, status(current)].filter(Boolean))].join(" · ") : label}
            </span>
          )}
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-label={label} align="start" sideOffset={6} collisionPadding={12}
          className="z-[60] flex max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[var(--radix-popover-content-available-width)] flex-col overflow-y-auto overscroll-contain rounded-xl border bg-popover p-2 text-popover-foreground shadow-lg">
          {custom ? (
            <form className="space-y-3 p-1" onSubmit={event => {
              event.preventDefault();
              if (customTag && !excludedTags.has(customTag)) choose(customTag);
              else setSubmitted(true);
            }}>
              <div className="space-y-2">
                <Label htmlFor={`${popupId}-custom`}>{text("admin.site.languagetag")}</Label>
                <Input id={`${popupId}-custom`} autoFocus value={value} placeholder="ar, ja-JP, sr-Latn"
                  autoCapitalize="none" spellCheck={false} aria-invalid={!!customError}
                  aria-describedby={customError ? `${popupId}-error` : undefined}
                  onChange={event => { setValue(event.target.value); setSubmitted(false); }} />
                {customError && <p id={`${popupId}-error`} role="alert" className="text-sm text-destructive">{text(customError)}</p>}
              </div>
              <div className="flex justify-between gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => reset()}>{text("admin.site.languageback")}</Button>
                <Button type="submit" size="sm" disabled={!value.trim()}>{text("admin.site.addlanguage")}</Button>
              </div>
            </form>
          ) : (
            <>
              <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-2.5 size-4 text-muted-foreground" />
                <Input autoFocus role="combobox" aria-label={text("admin.site.languagesearch")} aria-autocomplete="list"
                  aria-expanded="true" aria-controls={`${popupId}-list`} aria-activedescendant={selected ? `${popupId}-option-${highlighted}` : undefined}
                  className="ps-9" placeholder={text("admin.site.languagesearch")} value={value} autoCapitalize="none" spellCheck={false}
                  onChange={event => { setValue(event.target.value); setHighlighted(-1); }} onKeyDown={navigate} />
              </div>
              <ul id={`${popupId}-list`} role="listbox" aria-label={text("admin.site.languageoptions")}
                className="my-1 min-h-0 max-h-64 overflow-y-auto overscroll-contain">
                {filtered.map(({ tag, name }, index) => (
                  <li key={tag} id={`${popupId}-option-${index}`} role="option" aria-selected={tag === current}
                    className={cn("flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2 text-sm hover:bg-accent hover:text-accent-foreground", index === highlighted && "bg-accent text-accent-foreground")}
                    onClick={() => choose(tag)}>
                    <span className="min-w-0 break-words">{name}
                      {status(tag) && <span className="ml-2 text-xs text-muted-foreground">{status(tag)}</span>}
                      {errorLanguages?.includes(tag) && <span className="ml-2 text-xs text-destructive">{text("admin.content.editor.haserrors")}</span>}
                    </span>
                    {name !== tag && <span className="shrink-0 font-mono text-xs text-muted-foreground">{tag}</span>}
                  </li>
                ))}
              </ul>
              {!filtered.length && <p role="status" className="px-2.5 py-3 text-sm text-muted-foreground">{text("admin.site.languagenomatches")}</p>}
              {adding && <div className="border-t pt-1">
                <Button type="button" variant="ghost" size="sm" className="w-full justify-start" onClick={() => reset(true)}>
                  <Plus aria-hidden="true" />{text("admin.site.languagecustom")}
                </Button>
              </div>}
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
