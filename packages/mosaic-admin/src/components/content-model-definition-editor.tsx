"use client";

import { useId, useMemo, useState, type ComponentProps } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useInterfaceText } from "@/components/providers";
import { LanguagePicker } from "@/components/language-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { IconPicker } from "@/components/ui/icon-picker";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { isVisualModelDraft, readModelDraft, type ContentFieldDraft, type ContentModelDraft } from "@/lib/content-model-draft";
import { CONTENT_FIELD_TYPES, contentLabel, contentMediaKind, type ContentFieldType, type ContentLabels } from "@/lib/content-models-contract";
import type { SiteLanguages } from "@/lib/contracts";

const textLimits: Partial<Record<ContentFieldType, number>> = { text: 200, textarea: 5000, link: 2000 };

function TextInput({ label, ...props }: ComponentProps<typeof Input> & { label: string }) {
  const id = useId();
  return <div className="min-w-0 space-y-1.5"><Label htmlFor={id}>{label}</Label><Input id={id} {...props} /></div>;
}

function Choice<T extends string>({ label, value, options, onChange, disabled, placeholder }: {
  label: string;
  value: T | "";
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled: boolean;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={value => onChange(value as T)} disabled={disabled}>
        <SelectTrigger id={id} className="w-full"><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

function Flag({ label, checked, disabled, onChange }: { label: string; checked?: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return <div className="flex items-center gap-2"><Checkbox id={id} checked={!!checked} disabled={disabled} onCheckedChange={value => onChange(value === true)} /><Label htmlFor={id}>{label}</Label></div>;
}

function setLabel(labels: ContentLabels, locale: string, value: string): ContentLabels {
  const next = { ...labels };
  if (value.trim()) next[locale] = value;
  else delete next[locale];
  return next;
}

function move<T>(items: T[], index: number, step: -1 | 1): T[] {
  const next = [...items];
  [next[index], next[index + step]] = [next[index + step], next[index]];
  return next;
}

function OrderActions({ index, length, onMove, onRemove, canRemove = true }: {
  index: number;
  length: number;
  onMove: (step: -1 | 1) => void;
  onRemove: () => void;
  canRemove?: boolean;
}) {
  const text = useInterfaceText();
  return (
    <div className="flex shrink-0 gap-1">
      <Button type="button" variant="ghost" size="icon-sm" aria-label={text("admin.content.builder.up")} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp /></Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={text("admin.content.builder.down")} disabled={index + 1 === length} onClick={() => onMove(1)}><ArrowDown /></Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={text("admin.content.builder.remove")} disabled={!canRemove} onClick={onRemove}><X /></Button>
    </div>
  );
}

function FieldEditor({ field, locale, disabled, systemFields, onChange }: {
  field: ContentFieldDraft;
  locale: string;
  disabled: boolean;
  systemFields?: { allowPublic: boolean; defaultIcon?: string };
  onChange: (field: ContentFieldDraft) => void;
}) {
  const text = useInterfaceText();
  const canLocalize = field.type === "text" || field.type === "textarea" || !!contentMediaKind(field.type);
  const canFilter = field.type === "select" && !!field.public;
  const limit = textLimits[field.type];
  const options = field.options ?? [];

  function changeType(type: ContentFieldType) {
    onChange({
      ...field,
      type,
      options: type === "select" ? [{ key: "", label: {} }] : undefined,
      maxLength: undefined,
      localized: type === "text" || type === "textarea" || contentMediaKind(type) ? field.localized : false,
      filterable: false,
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <TextInput label={text("admin.content.field.label")} value={field.label[locale] ?? ""} maxLength={80}
          onChange={event => onChange({ ...field, label: setLabel(field.label, locale, event.target.value) })} />
        <TextInput label={text("admin.content.field.key")} value={field.key} className="font-mono" maxLength={40}
          onChange={event => onChange({ ...field, key: event.target.value })} />
        <Choice label={text("admin.content.field.type")} value={field.type} disabled={disabled} onChange={changeType}
          options={CONTENT_FIELD_TYPES.filter(type => !systemFields || !contentMediaKind(type)).map(type => ({ value: type, label: text(`admin.content.builder.type.${type}`) }))} />
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        {!systemFields && <Flag label={text("admin.content.field.required")} checked={field.required} disabled={disabled} onChange={required => onChange({ ...field, required })} />}
        {!systemFields && <Flag label={text("admin.content.field.localized")} checked={field.localized} disabled={disabled || !canLocalize} onChange={localized => onChange({ ...field, localized })} />}
        {(!systemFields || systemFields.allowPublic) && <Flag label={text("admin.content.field.public")} checked={field.public} disabled={disabled}
          onChange={isPublic => onChange({ ...field, public: isPublic, filterable: isPublic && !!field.filterable })} />}
        {!systemFields && field.type === "select" && <Flag label={text("admin.content.field.filterable")} checked={field.filterable}
          disabled={disabled || !canFilter} onChange={filterable => onChange({ ...field, filterable })} />}
      </div>
      {limit && <div className="max-w-48"><TextInput label={text("admin.content.builder.maxlength")} type="number" min={1} max={limit} step={1}
        value={field.maxLength ?? ""} placeholder={String(limit)}
        onChange={event => onChange({ ...field, maxLength: event.target.value ? event.target.valueAsNumber : undefined })} /></div>}
      {field.type === "select" && (
        <div className="space-y-3 border-t pt-3">
          <p className="text-sm font-medium">{text("admin.content.builder.options")}</p>
          {options.map((option, index) => (
            <div key={index} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <TextInput label={text("admin.content.builder.optionlabel")} value={option.label[locale] ?? ""} maxLength={80} onChange={event => onChange({
                ...field, options: options.map((item, i) => i === index ? { ...item, label: setLabel(item.label, locale, event.target.value) } : item),
              })} />
              <TextInput label={text("admin.content.builder.optionkey")} value={option.key} className="font-mono" maxLength={40} onChange={event => onChange({
                ...field, options: options.map((item, i) => i === index ? { ...item, key: event.target.value } : item),
              })} />
              {!disabled && <OrderActions index={index} length={options.length} canRemove={options.length > 1}
                onMove={step => onChange({ ...field, options: move(options, index, step) })}
                onRemove={() => onChange({ ...field, options: options.filter((_, i) => i !== index) })} />}
            </div>
          ))}
          {!disabled && <Button type="button" size="sm" variant="outline" disabled={options.length >= 60}
            onClick={() => onChange({ ...field, options: [...options, { key: "", label: {} }] })}><Plus />{text("admin.content.builder.addoption")}</Button>}
        </div>
      )}
    </div>
  );
}

type EditorProps = {
  source: string;
  onChange: (source: string) => void;
  languages: SiteLanguages;
  jsonLabel: string;
  modelKey?: string;
  readOnly?: boolean;
  busy?: boolean;
  systemFields?: { allowPublic: boolean; defaultIcon?: string };
};

export function ContentModelDefinitionEditor({ source, onChange, languages, jsonLabel, modelKey, systemFields, readOnly = false, busy = false }: EditorProps) {
  const text = useInterfaceText();
  const jsonId = useId();
  const [mode, setMode] = useState<"visual" | "json">("visual");
  const [locale, setLocale] = useState(languages.defaultLanguage);
  const [switchBlocked, setSwitchBlocked] = useState(false);
  const raw = useMemo(() => readModelDraft(source), [source]);
  const parsed = systemFields
    ? raw && Object.keys(raw).every(key => key === "fields" || key === "icon") && (raw.icon == null || typeof raw.icon === "string")
      ? { kind: "multiple", label: {}, fields: raw.fields, menu: { icon: raw.icon ?? undefined } } : null
    : raw;
  const visual = isVisualModelDraft(parsed) && (!modelKey || parsed.modelKey === undefined || parsed.modelKey === modelKey);
  const shownMode = mode === "visual" && visual ? "visual" : "json";

  function selectMode(next: "visual" | "json") {
    setSwitchBlocked(next === "visual" && !visual);
    if (next === "json" || visual) setMode(next);
  }

  return (
    <div className="space-y-4">
      <div role="group" aria-label={text("admin.content.builder.mode")} className="inline-flex rounded-md border bg-muted p-0.5">
        <Button type="button" size="sm" variant={shownMode === "visual" ? "secondary" : "ghost"} aria-pressed={shownMode === "visual"} onClick={() => selectMode("visual")}>
          {text("admin.content.builder.visual")}
        </Button>
        <Button type="button" size="sm" variant={shownMode === "json" ? "secondary" : "ghost"} aria-pressed={shownMode === "json"} onClick={() => selectMode("json")}>
          JSON
        </Button>
      </div>
      {shownMode === "visual" && visual ? (
        <VisualDefinition definition={parsed} onChange={definition => onChange(JSON.stringify(systemFields ? { fields: definition.fields, icon: definition.menu?.icon ?? null } : definition, null, 2))}
          languages={languages} locale={locale} onLocaleChange={setLocale} disabled={readOnly || busy} modelKey={modelKey} systemFields={systemFields} />
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor={jsonId}>{jsonLabel}</Label>
          <Textarea id={jsonId} className="min-h-72 font-mono text-xs" value={source} readOnly={readOnly} disabled={busy} spellCheck={false}
            onChange={event => { setSwitchBlocked(false); onChange(event.target.value); }} aria-invalid={switchBlocked || undefined} />
          {switchBlocked && <p role="alert" className="text-sm text-destructive">{text("admin.content.builder.invalidvisual")}</p>}
        </div>
      )}
    </div>
  );
}

function VisualDefinition({ definition, onChange, languages, locale, onLocaleChange, disabled, modelKey, systemFields }: {
  definition: ContentModelDraft;
  onChange: (definition: ContentModelDraft) => void;
  languages: SiteLanguages;
  locale: string;
  onLocaleChange: (locale: string) => void;
  disabled: boolean;
  modelKey?: string;
  systemFields?: { allowPublic: boolean; defaultIcon?: string };
}) {
  const text = useInterfaceText();
  const { fields, label, listColumns: columns = [], menu = {} } = definition;
  const codes = [...new Set([
    languages.defaultLanguage,
    ...languages.enabledLanguages,
    ...Object.keys(label), ...Object.keys(menu.groupLabel ?? {}),
    ...fields.flatMap(field => [...Object.keys(field.label), ...(field.options ?? []).flatMap(option => Object.keys(option.label))]),
  ])].filter(Boolean);
  const availableColumns = [...new Map(fields.filter(field => field.key && !columns.includes(field.key)).map(field => [field.key, field])).values()];
  const setFields = (next: ContentFieldDraft[]) => onChange({ ...definition, fields: next });
  const setColumns = (next: string[]) => onChange({ ...definition, listColumns: next });
  const setMenu = (patch: ContentModelDraft["menu"]) => onChange({ ...definition, menu: { ...menu, ...patch } });

  function replaceField(index: number, next: ContentFieldDraft) {
    const previous = fields[index].key;
    onChange({
      ...definition,
      fields: fields.map((field, i) => i === index ? next : field),
      listColumns: definition.listColumns?.flatMap(key => key !== previous ? [key] : next.key ? [next.key] : []),
    });
  }

  return (
    <div className="space-y-5">
      <div className="max-w-80 space-y-1.5">
        <Label>{text("admin.content.builder.labellanguage")}</Label>
        <LanguagePicker label={text("admin.content.builder.labellanguage")} value={locale} tags={codes}
          enabled={languages.enabledLanguages} defaultLanguage={languages.defaultLanguage} onChange={onLocaleChange} />
      </div>
      <fieldset disabled={disabled} className="min-w-0 space-y-5">
        <IconPicker name={label[locale] || modelKey} value={menu.icon} defaultIcon={systemFields?.defaultIcon}
          disabled={disabled} onChange={icon => setMenu({ icon: icon ?? undefined })} />
        {!systemFields && <div className="grid gap-3 rounded-md border p-4 sm:grid-cols-3">
          <TextInput label={text("admin.content.builder.name")} value={label[locale] ?? ""} maxLength={80}
            onChange={event => onChange({ ...definition, label: setLabel(label, locale, event.target.value) })} />
          <TextInput label={text("admin.content.models.key")} value={modelKey ?? definition.modelKey ?? ""} readOnly={!!modelKey} maxLength={60} className="font-mono"
            onChange={event => onChange({ ...definition, modelKey: event.target.value })} />
          <Choice label={text("admin.content.definition.kind")} value={definition.kind} disabled={disabled} onChange={kind => onChange({ ...definition, kind })}
            options={[{ value: "singleton", label: text("admin.content.kind.singleton") }, { value: "multiple", label: text("admin.content.kind.multiple") }]} />
          <TextInput label={text("admin.content.builder.menulabel")} value={menu.groupLabel?.[locale] ?? ""} maxLength={40}
            onChange={event => setMenu({ groupLabel: setLabel(menu.groupLabel ?? {}, locale, event.target.value) })} />
          <TextInput label={text("admin.content.builder.menukey")} value={menu.group ?? ""} placeholder="general" maxLength={40} className="font-mono"
            onChange={event => setMenu({ group: event.target.value || undefined })} />
          <TextInput label={text("admin.content.builder.menuorder")} type="number" min={0} max={9999} step={1} value={menu.order ?? ""} placeholder="100"
            onChange={event => setMenu({ order: event.target.value ? event.target.valueAsNumber : undefined })} />
          <div className="space-y-2 sm:col-span-3">
            <Flag label={text("admin.content.builder.menushow")} checked={menu.showInSidebar !== false} disabled={disabled}
              onChange={showInSidebar => setMenu({ showInSidebar })} />
            <p className="text-sm text-muted-foreground">{text("admin.content.builder.menushowhint")}</p>
          </div>
        </div>}

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{text("admin.content.definition.fields")}</h3>
            {!disabled && <Button type="button" size="sm" variant="outline" disabled={fields.length >= 40}
              onClick={() => setFields([...fields, { key: "", type: "text", label: {} }])}><Plus />{text("admin.content.builder.addfield")}</Button>}
          </div>
          {fields.map((field, index) => (
            <div key={index} role="group" aria-label={field.key || text("admin.content.builder.newfield")} className="space-y-3 rounded-md border p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-all text-sm font-medium">{field.key || text("admin.content.builder.newfield")}</span>
                {!disabled && <OrderActions index={index} length={fields.length} canRemove={!!systemFields || fields.length > 1}
                  onMove={step => setFields(move(fields, index, step))}
                  onRemove={() => onChange({ ...definition, fields: fields.filter((_, i) => i !== index), listColumns: columns.filter(key => key !== field.key) })} />}
              </div>
              <FieldEditor field={field} locale={locale} disabled={disabled} systemFields={systemFields} onChange={next => replaceField(index, next)} />
            </div>
          ))}
        </section>

        {!systemFields && (definition.kind === "multiple" || columns.length > 0) && (
          <section className="space-y-3 rounded-md border p-4">
            <h3 className="text-sm font-semibold">{text("admin.content.builder.columns")}</h3>
            {columns.map((key, index) => (
              <div key={index} className="flex items-center justify-between gap-2 rounded-md bg-muted px-2">
                <span className="min-w-0 break-all text-sm">{contentLabel(fields.find(field => field.key === key)?.label, locale) || key}</span>
                {!disabled && <OrderActions index={index} length={columns.length} onMove={step => setColumns(move(columns, index, step))}
                  onRemove={() => setColumns(columns.filter((_, i) => i !== index))} />}
              </div>
            ))}
            {!disabled && <Choice label={text("admin.content.builder.addcolumn")} value="" disabled={!availableColumns.length || columns.length >= 6}
              placeholder={text("admin.content.builder.choosefield")} onChange={key => setColumns([...columns, key])}
              options={availableColumns.map(field => ({ value: field.key, label: contentLabel(field.label, locale) || field.key }))} />}
          </section>
        )}
      </fieldset>
    </div>
  );
}
