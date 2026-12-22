"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Braces, Check, GripVertical, Plus, Search } from "lucide-react";
import type { ContentReferenceField, MetadataReference } from "@mosaic-base/site-contract";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog-view";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import type { InterfaceKey } from "../../lib/interface-text";
import type { ReferenceTarget } from "../../lib/content-references";
import type { MetadataCandidate, useMetadataCandidates, useMetadataPreview } from "../../lib/metadata-references-client";

const follow = "__follow__";

export type PickerProps = {
  target: ReferenceTarget;
  initial?: MetadataReference;
  onPick: (reference: MetadataReference, type: ContentReferenceField["type"]) => void;
  onOpenChange: (open: boolean) => void;
  includeImage?: boolean;
};

export type PickerAdapter = {
  t: (key: InterfaceKey) => string;
  useCandidates: typeof useMetadataCandidates;
  usePreview: typeof useMetadataPreview;
  matches: (type: ContentReferenceField["type"], candidate: MetadataCandidate, includeImage?: boolean) => boolean;
  preview: (value: ReturnType<typeof useMetadataPreview>, richText: boolean) => ReactNode;
  writeDrag?: (transfer: DataTransfer, reference: MetadataReference, image: boolean) => void;
};

export function MetadataPickerViewFields({ adapter, target, initial, onPick, onOpenChange, includeImage, inline = false, shortcut = false, floating = false }:
  PickerProps & { adapter: PickerAdapter; inline?: boolean; shortcut?: boolean; floating?: boolean }) {
  const { t } = adapter;
  const id = useId();
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState(initial ? `${initial.scope}/${initial.group}/${initial.field}` : "");
  const [language, setLanguage] = useState(initial?.language ?? follow);
  const [confirm, setConfirm] = useState<string>();
  const explicitLanguage = language === follow ? undefined : language;
  const languages = [...new Set([...(target.languages ?? []), ...(initial?.language ? [initial.language] : [])])];
  const candidates = adapter.useCandidates(target, explicitLanguage);
  const query = search.trim().toLowerCase();
  const groups = (candidates.groups ?? []).flatMap(group => {
    if (includeImage && group.scope !== "shared") return [];
    const fields = Object.entries(group.fields).filter(([, source]) => adapter.matches(target.field.type, source, includeImage))
      .map(([field, source]) => ({ id: `${group.scope}/${group.key}/${field}`, source, reference: {
        kind: "ref", scope: group.scope, group: group.key, field, ...(explicitLanguage && { language: explicitLanguage }),
      } satisfies MetadataReference }));
    return fields.length ? [{ ...group, fields }] : [];
  });
  const matching = groups.flatMap(group => {
    const fields = group.fields.filter(({ source, reference }) =>
      `${group.title} ${group.key} ${group.scope} ${reference.field} ${source.type}`.toLowerCase().includes(query));
    return fields.length ? [{ ...group, fields }] : [];
  });
  const results = matching.flatMap(group => group.fields);
  const selected = results.find(field => field.id === selection) ?? (shortcut ? results[0] : undefined);
  const isImage = selected?.source.type === "image";
  const preview = adapter.usePreview(includeImage && isImage ? { ...target, field: { type: "image" } } : target, selected?.reference);
  const ready = !!selected && !preview.pending && !preview.failed && preview.value !== undefined;
  const optionId = (value: string) => `${id}-${value}`;

  useEffect(() => {
    if (!selected || !ready || confirm !== selected.id) return;
    const frame = requestAnimationFrame(() => {
      setConfirm(undefined);
      onPick(selected.reference, selected.source.type);
      onOpenChange(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [confirm, onOpenChange, onPick, ready, selected]);

  function apply() {
    if (!selected || !ready) return;
    onPick(selected.reference, selected.source.type);
    onOpenChange(false);
  }

  return <>
    <div className="flex flex-wrap items-end gap-2">
      <div className="relative min-w-44 flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
        <Input type="search" role={shortcut ? "combobox" : undefined} aria-label={t("admin.content.reference.search")}
          aria-expanded={shortcut ? true : undefined} aria-controls={shortcut ? id + "-options" : undefined}
          aria-activedescendant={shortcut && selected ? optionId(selected.id) : undefined} aria-autocomplete={shortcut ? "list" : undefined}
          placeholder={t("admin.content.reference.search")} value={search}
          onChange={event => { setSearch(event.currentTarget.value); setSelection(""); setConfirm(undefined); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (ready) apply();
              else if (shortcut && selected && preview.pending) setConfirm(selected.id);
            }
            if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
              event.preventDefault();
              const current = results.findIndex(field => field.id === selected?.id);
              const step = event.key === "ArrowDown" ? 1 : -1;
              const next = results[(current < 0 ? (step === 1 ? 0 : results.length - 1) : (current + step + results.length) % results.length)];
              setConfirm(undefined);
              setSelection(next.id);
              document.getElementById(optionId(next.id))?.scrollIntoView({ block: "nearest" });
            }
          }} className="pl-9" />
      </div>
      {languages.length > 0 && <div className="space-y-1">
        <Label htmlFor={id} className="text-xs text-muted-foreground">{t("admin.content.reference.language")}</Label>
        <Select value={language} onValueChange={next => { setConfirm(undefined); setLanguage(next); }}>
          <SelectTrigger id={id}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={follow}>{t("admin.content.reference.follow")}</SelectItem>
            {languages.map(tag => <SelectItem value={tag} key={tag}>{tag}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>}
    </div>
    {candidates.failed ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
      {t("admin.content.reference.loaderror")}
      <Button type="button" variant="outline" size="sm" onClick={candidates.retry}>{t("admin.content.reference.retry")}</Button>
    </div> : !candidates.groups ? <p role="status" className="text-sm text-muted-foreground">{t("admin.content.reference.loading")}</p>
      : matching.length ? <div id={id + "-options"} role={shortcut ? "listbox" : undefined}
        aria-label={shortcut ? t("admin.content.reference.title") : undefined} className="max-h-48 space-y-3 overflow-y-auto rounded-md border bg-background p-2">
        {matching.map(group => <div key={`${group.scope}/${group.key}`}>
          <div className="px-2 py-1">
            <p className="break-words text-sm font-medium">{group.title}</p>
            <p className="break-all text-xs text-muted-foreground">{group.scope !== "shared" && `${group.scope} · `}{group.key}</p>
          </div>
          <ul>{group.fields.map(({ id, source, reference }) => <li key={id}>
            <button type="button" id={optionId(id)} role={shortcut ? "option" : undefined} tabIndex={shortcut ? -1 : undefined}
              aria-selected={shortcut ? selected?.id === id : undefined} aria-pressed={shortcut ? undefined : selected?.id === id}
              onClick={() => { setSelection(id); if (shortcut) setConfirm(id); }}
              aria-label={`${group.scope === "shared" ? "" : `${group.scope} · `}${group.key} · ${reference.field} · ${source.type}`}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-sky-500/10 aria-selected:bg-sky-500/10">
              <Braces className="size-3.5 shrink-0" /><span className="min-w-0 flex-1 break-all">{reference.field}</span>
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{source.type}</span>
            </button>
          </li>)}</ul>
        </div>)}
      </div> : <p role="status" className="text-sm text-muted-foreground">{t(groups.length ? "admin.content.reference.noresults" : "admin.content.reference.empty")}</p>}
    {selected && <div className="rounded-md border bg-background p-3">
      {adapter.preview(preview, target.field.type === "richText")}
    </div>}
    <div className="flex flex-wrap items-center justify-end gap-2">
      {inline && !shortcut && selected && ready && adapter.writeDrag && <span draggable onDragStart={event => adapter.writeDrag?.(event.dataTransfer, selected.reference, !!isImage)}
        className="mr-auto inline-flex min-h-8 cursor-grab items-center gap-1.5 rounded-md border border-dashed px-2 text-xs text-muted-foreground active:cursor-grabbing">
        <GripVertical className="size-3.5" />{t("admin.content.reference.drag")}
      </span>}
      {inline || floating || <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>{t("admin.ui.cancel")}</Button>}
      <Button type="button" variant="default" size="icon-sm" aria-label={t(inline ? "admin.content.reference.insert" : "admin.content.reference.select")}
        disabled={!ready} onClick={apply}>{inline ? <Plus /> : <Check />}</Button>
    </div>
  </>;
}

export function MetadataPickerView({ open, returnFocus, ...props }: PickerProps & { adapter: PickerAdapter; open: boolean; returnFocus?: () => void }) {
  const { t } = props.adapter;
  return <Dialog open={open} onOpenChange={props.onOpenChange}>
    <DialogContent closeLabel={t("admin.ui.close")} className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={returnFocus ? event => { event.preventDefault(); returnFocus(); } : undefined}>
      <DialogTitle>{t("admin.content.reference.title")}</DialogTitle>
      <DialogDescription>{t("admin.content.reference.description")}</DialogDescription>
      {open && <MetadataPickerViewFields {...props} />}
    </DialogContent>
  </Dialog>;
}
