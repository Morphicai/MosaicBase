"use client";

import { useId, useRef } from "react";
import { ContentFieldControl, metadataField } from "@/components/content-field-control";
import { ContentReferenceField } from "@/components/content-reference-field";
import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { contentLabel, type ContentFieldDefinition, type ContentValue, type EditableExtensionValue } from "@/lib/content-models-contract";
import { isContentReference } from "@/lib/content-references";

export function SystemContentValues({ fields, values, language, languages, disabled, onChange }: {
  fields: ContentFieldDefinition[]; values: Record<string, EditableExtensionValue | null>;
  disabled: boolean; onChange: (key: string, value: EditableExtensionValue | null) => void;
  language?: string; languages?: string[];
}) {
  const id = useId();
  const t = useInterfaceText();
  const locale = useInterfaceLocale();
  const directValues = useRef<Record<string, ContentValue | null>>({});
  if (!fields.length) return null;
  return <section className="space-y-4 rounded-lg border p-4">
    <h2 className="text-sm font-semibold">{t("admin.content.system.extensions")}</h2>
    {fields.map(field => {
      const path = `extensions.${field.key}`;
      const value = values[field.key];
      const reference = isContentReference(value) ? value : undefined;
      const directValue = isContentReference(value) ? directValues.current[field.key] : value;
      const direct = directValue == null ? "" : String(directValue);
      const control = <ContentFieldControl field={field} id={`${id}-${field.key}`} value={direct} disabled={disabled}
        onChange={value => onChange(field.key, value === "" ? null : field.type === "boolean" ? value === "true" : field.type === "number" ? Number(value) : value)} />;
      return <div key={field.key} className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={`${id}-${field.key}`}>{contentLabel(field.label, locale) || field.key}</Label>
          {!field.public && <Badge variant="outline">{t("admin.content.editor.internal")}</Badge>}
        </div>
        <ContentReferenceField target={{ path, field: metadataField(field), locale: language, languages }}
          reference={reference} onReferenceChange={next => {
            if (next && !reference) directValues.current[field.key] = directValue ?? null;
            onChange(field.key, next ?? directValues.current[field.key] ?? null);
          }}
          directText={direct} multiline={field.type === "textarea"} disabled={disabled}>{control}</ContentReferenceField>
      </div>
    })}
  </section>;
}
