"use client";

import { useEffect, useState } from "react";
import type { MetadataReference, TranslationReference } from "@mosaic-base/site-contract";
import { useInterfaceLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MetadataPickerFields } from "./metadata-picker";
import { referenceLabel, type ReferenceTarget } from "@/lib/content-references";
import type { I18nEntriesPage, I18nEntry, I18nNamespacesPage } from "@/lib/core";

export function TranslationPickerFields({ target, onPick, initial }: {
  target: ReferenceTarget;
  onPick: (reference: TranslationReference) => void;
  initial?: TranslationReference;
}) {
  const zh = useInterfaceLocale() === "zh-CN";
  const [namespaces, setNamespaces] = useState<string[]>();
  const [namespace, setNamespace] = useState(initial?.namespace ?? "");
  const [keyword, setKeyword] = useState("");
  const [entries, setEntries] = useState<I18nEntry[]>();
  const [selected, setSelected] = useState(initial);
  const [parameter, setParameter] = useState<string>();
  const [failed, setFailed] = useState(false);
  const locale = target.locale ?? "en-US";
  const maxLength = target.field.maxLength ?? 100;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/i18n/namespaces", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Translation namespaces unavailable");
      const { namespaces: names }: I18nNamespacesPage = await response.json();
      setNamespaces(names.map(item => item.namespace));
      setNamespace(current => current || names.find(item => item.namespace === "portal")?.namespace || names[0]?.namespace || "");
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!namespace || selected) return;
    const controller = new AbortController();
    setEntries(undefined);
    setFailed(false);
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ namespace, keyword, pageSize: "30" });
      fetch(`/api/i18n/entries?${query}`, { signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error("Translation entries unavailable");
        const { items }: I18nEntriesPage = await response.json();
        setEntries(items);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [namespace, keyword, selected]);

  const draftParameters = selected
    ? Object.keys(selected.parameters ?? {})
    : [];
  function changeParameter(name: string, value: string | MetadataReference) {
    setSelected(current => current && ({ ...current, parameters: { ...current.parameters, [name]: value } }));
  }

  if (selected && parameter) return <MetadataPickerFields
    target={{ ...target, translations: false, field: { type: "text" } }}
    onOpenChange={open => { if (!open) setParameter(undefined); }}
    onPick={value => { changeParameter(parameter, value); setParameter(undefined); }} />;

  if (selected) return <div className="space-y-2">
    <Button type="button" size="xs" variant="ghost" onClick={() => setSelected(undefined)}>{zh ? "重新选择词条" : "Choose another entry"}</Button>
    <p className="break-all text-xs text-muted-foreground">{referenceLabel(selected)}</p>
    {draftParameters.map(name => {
      const value = selected.parameters?.[name];
      return <div key={name} className="flex items-center gap-2">
        <Input aria-label={name} placeholder={name} value={typeof value === "string" ? value : value ? referenceLabel(value) : ""}
          onChange={event => changeParameter(name, event.currentTarget.value)} />
        <Button type="button" size="xs" variant="outline" onClick={() => setParameter(name)}>{zh ? "选择元数据" : "Choose metadata"}</Button>
      </div>;
    })}
    <label className="block space-y-1 text-xs text-muted-foreground">
      <span>{zh ? "兜底文字" : "Fallback text"} · {selected.fallback.locale}</span>
      <Input maxLength={maxLength} value={selected.fallback.text}
        onChange={event => {
          const text = event.currentTarget.value;
          setSelected({ ...selected, fallback: { ...selected.fallback, text } });
        }} />
    </label>
    <Button type="button" size="sm" disabled={!selected.fallback.text.trim() || selected.fallback.text.length > maxLength ||
      draftParameters.some(name => !selected.parameters?.[name])} onClick={() => onPick(selected)}>
      {zh ? "使用词条" : "Use translation"}
    </Button>
  </div>;

  return <div className="space-y-2">
    {namespaces && namespaces.length > 0 && <Select value={namespace} onValueChange={setNamespace}>
      <SelectTrigger aria-label={zh ? "翻译命名空间" : "Translation namespace"}><SelectValue /></SelectTrigger>
      <SelectContent>{namespaces.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
    </Select>}
    <Input type="search" value={keyword} onChange={event => setKeyword(event.currentTarget.value)}
      placeholder={zh ? "搜索词条或译文" : "Search entries or translations"} />
    {failed && <p role="status" className="text-sm text-muted-foreground">{zh ? "无法读取翻译词条" : "Translation entries are unavailable"}</p>}
    {!failed && namespaces && (entries?.length === 0 || namespaces.length === 0) &&
      <p role="status" className="text-sm text-muted-foreground">{zh ? "没有符合的词条" : "No matching entries"}</p>}
    {entries?.map(entry => {
      const available = Object.entries(entry.translations).filter((pair): pair is [string, string] =>
        typeof pair[1] === "string" && !!pair[1].trim());
      const [language, sample] = available.find(([language]) => language === locale) ??
        available.find(([language]) => language === "en-US") ?? available[0] ?? [locale, ""];
      const names = [...new Set(available.flatMap(([, sample]) =>
        [...sample.matchAll(/\{([a-zA-Z][a-zA-Z0-9_]{0,39})\}/g)].map(match => match[1])))];
      return <Button key={entry.key} type="button" variant="ghost" size="sm"
        className="h-auto w-full flex-col items-start gap-0.5 text-start whitespace-normal"
        onClick={() => setSelected({ kind: "message", namespace, key: entry.key,
          fallback: { text: names.length || sample.length > maxLength ? "" : sample, locale: language },
          ...(names.length && { parameters: Object.fromEntries(names.map(name => [name, ""])) }),
        })}>
        <span className="break-all">{entry.key}</span>
        {sample && <span lang={language} className="text-xs text-muted-foreground">{sample}</span>}
      </Button>;
    })}
  </div>;
}
