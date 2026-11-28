"use client";

import { useId, useState } from "react";
import { Plus, X } from "lucide-react";
import { RichEditor } from "@/components/editor/rich-editor";
import { MediaPicker } from "@/components/media-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const labels = {
  text: ["文本", "Text"], number: ["数字", "Number"], boolean: ["开关", "Boolean"],
  date: ["日期", "Date"], dateTime: ["日期和时间", "Date and time"], enum: ["选项", "Select"],
  link: ["链接", "Link"], image: ["图片", "Image"], video: ["视频", "Video"], audio: ["音频", "Audio"],
  file: ["文件", "File"], richText: ["富文本", "Rich text"], object: ["对象", "Object"], list: ["列表", "List"],
} as const;

type FieldType = keyof typeof labels;
type MediaType = "image" | "video" | "audio" | "file";
export type MetadataField = {
  type: FieldType; required?: boolean; localized?: boolean; public?: boolean; min?: number; max?: number;
  options?: string[]; fields?: Record<string, MetadataField>; items?: MetadataField;
  origins?: string[]; allowRelative?: boolean;
};
export type FieldDraft = Omit<MetadataField, "fields" | "items"> & {
  key: string; id: string; fields?: FieldDraft[]; items?: FieldDraft;
};
export type Translate = (cn: string, en: string) => string;

const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm";
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const fieldKey = /^[a-z][a-zA-Z0-9_-]{0,63}$/;
const mediaTypes = ["image", "video", "audio", "file"];
const numberValue = (input: HTMLInputElement) => Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : undefined;

export function draftField(key: string, field: MetadataField = { type: "text" }, id = crypto.randomUUID()): FieldDraft {
  const { fields, items, ...rest } = field;
  return { ...rest, id, key, fields: fields && Object.entries(fields).map(([name, child]) => draftField(name, child, id + "/" + name)),
    items: items && draftField("", items, id + "/item") };
}

export function saveFields(fields: FieldDraft[]): Record<string, MetadataField> {
  const keys = new Set<string>();
  return Object.fromEntries(fields.map(field => {
    if (!fieldKey.test(field.key) || ["constructor", "prototype"].includes(field.key) || keys.has(field.key)) {
      throw new Error(field.key || "key");
    }
    keys.add(field.key);
    return [field.key, saveField(field)];
  }));
}

function saveField(field: FieldDraft): MetadataField {
  const { id: _id, key, fields, items, options, ...value } = field;
  if (field.type === "enum" && (!options?.length || options.some(option => !option.trim()) || new Set(options).size !== options.length)) {
    throw new Error(key || "options");
  }
  return { ...value, ...(field.type === "enum" && { options }), ...(fields && { fields: saveFields(fields) }),
    ...(items && { items: saveField(items) }) };
}

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}><X /></Button>;
}

export function MetadataFieldList({ fields, onChange, t, depth = 0 }: {
  fields: FieldDraft[]; onChange: (fields: FieldDraft[]) => void; t: Translate; depth?: number;
}) {
  return <div className="space-y-3">
    {fields.map((field, index) => <div key={field.id} className="space-y-3 rounded-md border p-3">
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1 text-sm">{t("字段键", "Field key")}
          <Input value={field.key} maxLength={64} onChange={event => onChange(fields.map((item, i) =>
            i === index ? { ...item, key: event.target.value } : item))} />
        </label>
        <Remove label={t("移除字段", "Remove field") + " " + (field.key || index + 1)}
          onClick={() => onChange(fields.filter((_, i) => i !== index))} />
      </div>
      <FieldDefinition field={field} depth={depth} t={t} onChange={value => onChange(fields.map((item, i) => i === index ? value : item))} />
    </div>)}
    <Button type="button" variant="outline" size="sm" disabled={fields.length >= 64} onClick={() => onChange([...fields, draftField("")])}>
      <Plus />{t("添加字段", "Add field")}
    </Button>
  </div>;
}

function FieldDefinition({ field, depth, t, onChange }: {
  field: FieldDraft; depth: number; t: Translate; onChange: (value: FieldDraft) => void;
}) {
  const { type } = field;
  function changeType(next: FieldType) {
    onChange({ id: field.id, key: field.key, type: next, required: field.required, public: field.public, localized: field.localized,
      ...(next === "enum" && { options: [""] }), ...(next === "object" && { fields: [] }),
      ...(next === "list" && { items: draftField("") }) });
  }
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="space-y-1 text-sm">{t("字段类型", "Field type")}
        <select className={selectClass} value={type} onChange={event => changeType(event.target.value as FieldType)}>
          {Object.entries(labels).filter(([key]) => depth < 4 || !["list", "object"].includes(key)).map(([key, label]) =>
            <option key={key} value={key}>{t(label[0], label[1])}</option>)}
        </select>
      </label>
      {type === "number" && <>
        <label className="space-y-1 text-sm">{t("最小值", "Minimum")}
          <Input type="number" step="any" value={field.min ?? ""} onChange={event => onChange({ ...field, min: numberValue(event.target) })} />
        </label>
        <label className="space-y-1 text-sm">{t("最大值", "Maximum")}
          <Input type="number" step="any" value={field.max ?? ""} onChange={event => onChange({ ...field, max: numberValue(event.target) })} />
        </label>
      </>}
    </div>
    <div className="flex flex-wrap gap-4 text-sm">
      <label className="inline-flex items-center gap-2"><input type="checkbox" checked={!!field.required}
        onChange={event => onChange({ ...field, required: event.target.checked })} />{t("必填", "Required")}</label>
      {depth === 0 && <>
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={!!field.localized}
          onChange={event => onChange({ ...field, localized: event.target.checked })} />{t("按语言填写", "Localize")}</label>
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={!!field.public}
          onChange={event => onChange({ ...field, public: event.target.checked })} />{t("允许公开读取", "Public field")}</label>
      </>}
    </div>
    {type === "enum" && <div className="space-y-2">
      {field.options?.map((option, index, items) => <div key={index} className="flex items-end gap-2">
        <label className="flex-1 space-y-1 text-sm">{t("选项", "Option")} {index + 1}
          <Input value={option} maxLength={160} onChange={event => onChange({ ...field,
            options: items.map((item, i) => i === index ? event.target.value : item) })} />
        </label>
        <Remove label={t("移除选项", "Remove option") + " " + (index + 1)}
          onClick={() => onChange({ ...field, options: items.filter((_, i) => i !== index) })} />
      </div>)}
      <Button type="button" variant="outline" size="sm" disabled={(field.options?.length ?? 0) >= 100}
        onClick={() => onChange({ ...field, options: [...(field.options ?? []), ""] })}><Plus />{t("添加选项", "Add option")}</Button>
    </div>}
    {type === "link" && <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={field.allowRelative !== false}
        onChange={event => onChange({ ...field, allowRelative: event.target.checked })} />{t("允许站内路径", "Allow site paths")}</label>
      <label className="block space-y-1 text-sm">{t("允许的来源（每行一个，留空表示不限）", "Allowed origins (one per line, empty for any)")}
        <Textarea key={field.id} defaultValue={field.origins?.join("\n")} rows={2} onChange={event => {
          const origins = event.target.value.split("\n").map(item => item.trim()).filter(Boolean);
          onChange({ ...field, origins: origins.length ? origins : undefined });
        }} />
      </label>
    </div>}
    {type === "object" && <MetadataFieldList fields={field.fields ?? []} onChange={fields => onChange({ ...field, fields })} depth={depth + 1} t={t} />}
    {type === "list" && field.items && <fieldset className="rounded-md border p-3">
      <legend className="px-1 text-sm">{t("列表项类型", "List item type")}</legend>
      <FieldDefinition field={field.items} onChange={items => onChange({ ...field, items })} t={t} depth={depth + 1} />
    </fieldset>}
  </div>;
}

type MediaPermissions = { browse: boolean; upload: boolean };
type ValueProps = {
  name: string; field: MetadataField; value: unknown; onChange: (value: unknown) => void;
  disabled: boolean; media: MediaPermissions; t: Translate;
};

export function MetadataFieldValue({ name, field, value, onChange, disabled, media, t }: ValueProps) {
  const id = useId();
  const [picker, setPicker] = useState(false);
  const { type } = field;
  const title = name + (field.required ? " *" : "");
  const optionalProps = { disabled, media, t };
  if (type === "object") {
    const data = record(value);
    return <fieldset className="space-y-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{title}</legend>
      {Object.entries(field.fields ?? {}).map(([key, child]) =>
        <MetadataFieldValue key={key} name={key} field={child} value={data[key]}
          onChange={next => {
            const changed = { ...data };
            if (next === undefined) delete changed[key];
            else changed[key] = next;
            onChange(Object.keys(changed).length ? changed : undefined);
          }} {...optionalProps} />)}
      {value !== undefined && !disabled && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(undefined)}>{t("清空对象", "Clear object")}</Button>}
    </fieldset>;
  }
  if (type === "list" && field.items) {
    const item = field.items;
    const values: unknown[] = Array.isArray(value) ? value : [];
    return <fieldset className="space-y-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{title}</legend>
      {values.map((entry, index) => <div key={index} className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><MetadataFieldValue name={t("第", "Item ") + (index + 1) + t("项", "")} field={item}
          value={entry} onChange={next => onChange(values.map((current, i) => i === index ? next : current))} {...optionalProps} /></div>
        {!disabled && <Remove label={t("移除第", "Remove item ") + (index + 1) + t("项", "")}
          onClick={() => onChange(values.filter((_, i) => i !== index))} />}
      </div>)}
      {!disabled && <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={values.length >= 200}
          onClick={() => onChange([...values, item.type === "object" ? {} : item.type === "list" ? [] : undefined])}><Plus />{t("添加一项", "Add item")}</Button>
        {value !== undefined && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(undefined)}>{t("清空列表", "Clear list")}</Button>}
      </div>}
    </fieldset>;
  }
  if (mediaTypes.includes(type)) {
    const file = typeof value === "string" ? value : undefined;
    return <fieldset className="space-y-2 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{title}</legend>
      {file && (type === "image" ? <img src={file} alt={name} className="max-h-36 rounded object-contain" />
        : <a href={file} target="_blank" rel="noreferrer" className="text-sm underline">{t("查看媒体", "View media")}</a>)}
      {!file && <p className="text-sm text-muted-foreground">{t("尚未选择文件", "No file selected")}</p>}
      {!disabled && media.browse && <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setPicker(true)}>{t("选择媒体", "Choose media")}</Button>
        {file && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(undefined)}>{t("清除", "Clear")}</Button>}
      </div>}
      {picker && <MediaPicker open onOpenChange={setPicker} kind={type as MediaType} canWrite={media.upload} purpose="media"
        onPick={asset => { onChange(asset.url); setPicker(false); }} />}
    </fieldset>;
  }
  if (type === "richText") return <fieldset className="space-y-2">
    <legend className="text-sm font-medium">{title}</legend>
    <RichEditor value={typeof value === "string" ? value : ""} onChange={onChange} readOnly={disabled} />
  </fieldset>;
  const text = typeof value === "string" ? value : "";
  return <label htmlFor={id} className="block space-y-1 text-sm">
    <span className="font-medium">{title}{type === "dateTime" && " (UTC)"}</span>
    {type === "enum" || type === "boolean" ? <select id={id} className={selectClass} disabled={disabled}
      value={type === "boolean" && typeof value === "boolean" ? String(value) : text}
      onChange={event => onChange(event.target.value ? type === "boolean" ? event.target.value === "true" : event.target.value : undefined)}>
      <option value="">{t("未填写", "Unset")}</option>
      {type === "boolean" ? <><option value="true">{t("是", "Yes")}</option><option value="false">{t("否", "No")}</option></>
        : field.options?.map(option => <option key={option} value={option}>{option}</option>)}
    </select> : <Input id={id} disabled={disabled} type={type === "dateTime" ? "datetime-local" : type === "number" || type === "date" ? type : "text"}
      step={type === "number" ? "any" : type === "dateTime" ? 1 : undefined} min={field.min} max={field.max}
      value={type === "dateTime" && text ? new Date(text).toISOString().slice(0, 19) : typeof value === "number" ? value : text}
      onChange={event => {
        const input = event.target.value;
        onChange(!input ? undefined : type === "number" ? numberValue(event.target)
          : type === "dateTime" ? new Date(input + "Z").toISOString() : input);
      }} />}
  </label>;
}
