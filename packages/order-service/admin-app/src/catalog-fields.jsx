import { ContentFields, ContentFieldOrder, ContentScalarInput, moveContentItem } from "../../../content-ui/src";
import { ProductGallery, ProductRichText } from "./product-content-fields";
import { Checkbox } from "@mosaic-admin/ui/checkbox";
import React, { useCallback, useEffect, useState } from "react";
import { Button, buttonVariants } from "@mosaic-admin/ui/button";
import { Braces, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@mosaic-admin/ui/popover";
import { MetadataPickerViewFields } from "@mosaic-admin/editor/metadata-picker-view";
import { Input } from "@mosaic-admin/ui/input";
import { Choice, Field, panel } from "./workspace-ui";

const newField = () => ({ key: "", label: "", type: "text", localized: false, required: false, public: true });

export function CategoryForm({ category, t, busy, save, close, types, typeMode = false }) {
  const [fields, setFields] = useState(category.fields ?? []);
  const change = (index, values) => setFields(list => list.map((field, position) =>
    position === index ? { ...field, ...values } : field));
  return <form className={panel + " grid gap-3"} onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    save(data.get("key"), { name: data.get("name"), sortOrder: Number(data.get("sortOrder")),
      expectedRevision: category.revision ?? 0, fields,
      ...(typeMode ? { subscriptions: data.has("subscriptions"), defaultDeliveryService: data.get("defaultDeliveryService") || null } :
        types && { defaultTypeKey: data.get("defaultTypeKey") || null }) });
  }}>
    <Field label={typeMode ? t("类型标识", "Type key") : t("分类标识", "Category key")}><Input name="key" required pattern={typeMode ? "[a-z][a-z0-9-]{0,79}" : "[a-z][a-z0-9-]{0,59}"}
      defaultValue={category.categoryKey} readOnly={!!category.categoryKey} /></Field>
    <Field label={typeMode ? t("类型名称", "Type name") : t("分类名称", "Category name")}><Input name="name" required maxLength={160} defaultValue={category.name} /></Field>
    {typeMode ? <label><input name="subscriptions" type="checkbox" defaultChecked={category.subscriptions === true} /> {t("允许订阅", "Allow subscriptions")}</label> : <Field label={t("排序", "Sort order")}><Input name="sortOrder" type="number" required min={0} max={9999} defaultValue={category.sortOrder ?? 0} /></Field>}
    {typeMode && <Field label={t("默认履约服务", "Default delivery service")}>
      <Input name="defaultDeliveryService" pattern="[a-z][a-z0-9-]{0,79}" defaultValue={category.defaultDeliveryService ?? ""} />
    </Field>}
    {!typeMode && types && <Field label={t("默认商品类型", "Default product type")}>
      <select name="defaultTypeKey" className="rounded border bg-background p-2" defaultValue={category.defaultTypeKey ?? ""}>
        <option value="">{t("无默认类型", "No default type")}</option>
        {types.map(type => <option key={type.typeKey} value={type.typeKey}>{type.name}</option>)}
      </select>
    </Field>}
    <ContentFields fields={fields} render={(field, _, index) => <fieldset key={index} className="grid min-w-0 gap-4 rounded-lg border p-4 sm:grid-cols-2">
      <Field label={t("字段标识", "Field key")}><Input required pattern="[a-z][a-zA-Z0-9_]{0,59}"
        value={field.key} onChange={event => change(index, { key: event.target.value })} /></Field>
      <Field label={t("显示名称", "Label")}><Input required maxLength={160} value={field.label}
        onChange={event => change(index, { label: event.target.value })} /></Field>
      <Field label={t("字段类型", "Field type")}>
        <Choice value={field.type} onValueChange={type => change(index, { type })} options={[
          { value: "text", label: t("文字", "Text") }, { value: "number", label: t("数字", "Number") },
          { value: "boolean", label: t("是或否", "Yes or no") },
          { value: "richText", label: t("富文本", "Rich text") }, { value: "gallery", label: t("图集", "Image gallery") },
        ]} />
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t pt-3 sm:col-span-2">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {Object.entries({ localized: t("翻译", "Translate"), required: t("必填", "Required"), public: t("公开", "Public") })
            .map(([key, label]) => <label key={key} className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <Checkbox checked={Boolean(field[key])} onCheckedChange={checked => change(index, { [key]: checked === true })} />
              {label}
            </label>)}
        </div>
        <ContentFieldOrder index={index} length={fields.length} labels={{
          up: t("上移字段", "Move field up"), down: t("下移字段", "Move field down"), remove: t("移除字段", "Remove field"),
        }} onMove={direction => setFields(list => moveContentItem(list, index, direction))}
        onRemove={() => setFields(list => list.filter((_, position) => position !== index))} />
      </div>
    </fieldset>} />
    <div className="actions">
      <Button type="button" variant="outline" disabled={fields.length >= 40} onClick={() => setFields(list => [...list, newField()])}>{t("添加字段", "Add field")}</Button>
      <Button disabled={busy}>{t("保存", "Save")}</Button>
      <Button type="button" variant="outline" onClick={close}>{t("取消", "Cancel")}</Button>
    </div>
  </form>;
}

const pickerLabels = {
  "admin.content.reference.title": ["选择共享元数据", "Choose shared metadata"],
  "admin.content.reference.description": ["从已公开的共享字段中选择并预览。", "Choose and preview a published shared field."],
  "admin.content.reference.search": ["搜索共享元数据", "Search shared metadata"],
  "admin.content.reference.loading": ["正在加载", "Loading"],
  "admin.content.reference.loaderror": ["共享元数据加载失败", "Could not load shared metadata"],
  "admin.content.reference.retry": ["重试", "Retry"],
  "admin.content.reference.noresults": ["没有匹配的共享字段", "No matching shared fields"],
  "admin.content.reference.empty": ["没有可用的共享字段", "No shared fields available"],
  "admin.content.reference.select": ["使用此字段", "Use this field"],
  "admin.ui.close": ["关闭", "Close"],
  "admin.ui.cancel": ["取消", "Cancel"],
};

const pendingCandidates = new WeakMap();

function loadSharedMetadataCandidates(api, locale) {
  let pending = pendingCandidates.get(api);
  if (!pending) {
    pending = new Map();
    pendingCandidates.set(api, pending);
  }
  const key = locale ?? "";
  if (!pending.has(key)) {
    const query = locale ? "?" + new URLSearchParams({ locale }) : "";
    pending.set(key, api("shared-metadata-candidates" + query).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

function useSharedMetadataCandidates(api, locale, enabled = true) {
  const [result, setResult] = useState({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setResult({});
    loadSharedMetadataCandidates(api, locale).then(groups => {
      if (active) setResult({ groups });
    }, () => {
      if (active) setResult({ failed: true });
    });
    return () => { active = false; };
  }, [api, locale, enabled, attempt]);
  return { ...result, retry: () => setAttempt(attempt + 1) };
}

function referencePreview(candidates, reference, type) {
  const group = candidates.groups?.find(item => item.scope === "shared" && item.key === reference?.group);
  const candidate = group?.fields[reference?.field];
  const valid = candidate?.type === type;
  return {
    pending: !candidates.groups && !candidates.failed,
    failed: !!candidates.failed || (!!candidates.groups && !valid),
    value: valid ? candidate.value : undefined,
    language: valid ? candidate.language : undefined,
    retry: candidates.retry,
  };
}

function SharedReferencePreview({ result, t }) {
  return <div role="status" className="grid min-w-0 gap-1 rounded-md border bg-muted/30 px-3 py-2 text-sm">
    {result.pending ? <span className="text-muted-foreground">{t("正在读取引用文案", "Loading referenced value")}</span> :
      result.failed || result.value === undefined ? <div className="flex flex-wrap items-center justify-between gap-2 text-destructive">
        <span>{t("此共享字段不可用", "Shared field unavailable")}</span>
        <Button type="button" variant="outline" size="sm" onClick={result.retry}>{t("重试", "Retry")}</Button>
      </div> : <>
        <span lang={result.language} className="whitespace-pre-wrap break-words">{String(result.value)}</span>
        {result.language && <span className="text-xs text-muted-foreground">{result.language}</span>}
      </>}
  </div>;
}

function ProductMetadataReference({ api, field, locale, locales, initial, name, t, id, ...fieldAttributes }) {
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState(initial?.scope === "shared" ? { ...initial, kind: "ref" } : null);
  const [literal, setLiteral] = useState(initial == null || typeof initial === "object" ? "" : String(initial));
  const literalName = `field:${locale}:${field.key}`;
  const candidates = useSharedMetadataCandidates(api, locale || locales[0], !!reference);
  const preview = reference && referencePreview(candidates, reference, field.type);
  return <Popover open={open} onOpenChange={setOpen}>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
      <input type="hidden" name={name} value={reference ? `${reference.group}/${reference.field}` : ""} />
      {reference ? <div className="grid min-w-0 gap-1">
        <SharedReferencePreview t={t} result={preview} />
        <span className="break-all text-xs text-muted-foreground">{reference.group}/{reference.field}</span>
      </div> :
        field.type === "boolean" ? <>
          <input type="hidden" name={literalName} value={literal} />
          <Choice id={id} {...fieldAttributes} value={literal || "unset"} onValueChange={value => setLiteral(value === "unset" ? "" : value)} options={[
            { value: "unset", label: t("未填写", "Unspecified") }, { value: "true", label: t("是", "Yes") },
            { value: "false", label: t("否", "No") },
          ]} />
        </> : <ContentScalarInput Input={Input} id={id} {...fieldAttributes} name={literalName} fieldType={field.type} limit={4000}
          value={literal} onChange={event => setLiteral(event.target.value)} />}
      <div className="actions">
        <PopoverTrigger type="button" {...(reference && { id, ...fieldAttributes })} className={buttonVariants({ size: "icon", variant: "outline" })}
          aria-label={reference ? t("更换共享元数据", "Replace shared metadata") : t("选择共享元数据", "Choose shared metadata")}>
          <Braces aria-hidden="true" />
        </PopoverTrigger>
        {reference && <Button size="icon" type="button" variant="ghost" onClick={() => setReference(null)}
          aria-label={t("移除引用", "Remove reference")}><X aria-hidden="true" /></Button>}
      </div>
    </div>
    {open && <PopoverContent align="end" collisionPadding={12}
      className="max-h-[var(--radix-popover-content-available-height)] w-[min(26rem,calc(100vw-2rem))] space-y-3 overflow-y-auto">
      <p className="text-sm font-medium">{t("引用整个字段", "Reference the whole field")}</p>
      <ProductMetadataDialog {...{ api, field, locale, locales, reference, t }} onOpenChange={setOpen} onPick={setReference} />
    </PopoverContent>}
  </Popover>;
}

function ProductMetadataDialog({ api, field, locale, locales, reference, t, onOpenChange, onPick }) {
  const [previewLocale, setPreviewLocale] = useState(locale || locales[0] || "");
  const candidates = useSharedMetadataCandidates(api, previewLocale);
  const adapter = {
    t: key => t(...pickerLabels[key]),
    useCandidates: () => candidates,
    usePreview: (_target, selected) => referencePreview(candidates, selected, field.type),
    matches: (type, candidate) => candidate.type === type,
    preview: result => <SharedReferencePreview {...{ result, t }} />,
  };
  return <>
    {!locale && locales.length > 1 && <Field label={t("预览语言", "Preview language")}>
      <Choice value={previewLocale} onValueChange={setPreviewLocale} options={locales.map(value => ({ value, label: value }))} />
    </Field>}
    <MetadataPickerViewFields floating {...{ onOpenChange, onPick, adapter }}
      target={{ field: { type: field.type }, locale: previewLocale || undefined, path: field.key }}
      initial={reference ?? undefined} />
  </>;
}

function ProductField({ api, field, locale, locales, presentation, t, error }) {
  const name = `field:${locale}:${field.key}`;
  const value = (locale ? presentation?.localized?.[locale] : presentation?.shared)?.[field.key];
  const load = useCallback(() => loadSharedMetadataCandidates(api, locale || locales[0]), [api, locale, locales[0]]);
  const label = field.label + (locale ? ` (${locale})` : "");
  return <Field label={label} error={error}>
    {field.type === "richText" ? <ProductRichText {...{ name, t, label }} initial={value} /> :
      field.type === "gallery" ? <ProductGallery {...{ name, t, label, load }} initial={value} /> :
      <ProductMetadataReference {...{ api, field, locale, locales, t }} name={`metadata:${locale}:${field.key}`} initial={value} />}
  </Field>;
}

export function ProductFields({ api, category, locales, presentation, t, fieldError }) {
  return <ContentFields fields={category.fields} locales={locales} render={(field, locale) =>
    <ProductField {...{ api, field, locale, locales, presentation, t }}
      error={fieldError?.field === field.key && (fieldError.locale ?? "") === locale ? fieldError.message : undefined} />} />;
}

export function categoryPayload(category, values) {
  if (!category) return { categoryKey: null };
  const fields = new Map(category.fields.map(field => [field.key, field]));
  const presentation = { shared: {}, localized: {} };
  for (const [name, value] of Object.entries(values)) {
    if (!name.startsWith("field:")) continue;
    const [, locale, field] = name.split(":");
    const definition = fields.get(field);
    if (definition) {
      const target = locale ? presentation.localized[locale] ??= {} : presentation.shared;
      target[field] = definition.type === "boolean" ? value === "true" :
        definition.type === "number" ? Number(value) : definition.type === "gallery" ? JSON.parse(value) : value;
    }
    delete values[name];
  }
  for (const [name, value] of Object.entries(values)) {
    if (!name.startsWith("metadata:")) continue;
    const [, locale, field] = name.split(":");
    const [group, key, extra] = value.split("/");
    if (!group || !key || extra !== undefined) throw new Error("Use group/field for metadata references");
    if (fields.has(field) && group && key) {
      const target = locale ? presentation.localized[locale] ??= {} : presentation.shared;
      target[field] = { scope: "shared", group, field: key };
    }
    delete values[name];
  }
  return { categoryKey: category.categoryKey, categoryRevision: category.revision, presentation };
}
