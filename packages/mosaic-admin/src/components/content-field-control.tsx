"use client";

import { useInterfaceLocale, useInterfaceText } from "@/components/providers";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { contentLabel, type ContentDisplayValue, type ContentFieldDefinition } from "@/lib/content-models-contract";
import type { ContentReferenceField } from "@mosaic-base/site-contract";

const UNSET = "__unset__";

export function metadataField(field: ContentFieldDefinition): ContentReferenceField {
    return {
        type: field.type === "select" ? "enum" : field.type === "textarea" ? "text" : field.type,
        required: field.required,
        ...(field.options && { options: field.options.map(option => option.key) }),
        ...(field.maxLength !== undefined && { maxLength: field.maxLength }),
    };
}

export function ContentMediaPreview({ value }: { value: ContentDisplayValue }) {
    if (typeof value !== "object") return null;
    return <a href={value.url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-2 break-all underline">
        {value.mimeType.startsWith("image/") && <img src={value.url} alt="" loading="lazy" className="size-10 shrink-0 rounded object-contain" />}
        {value.name || value.mimeType}
    </a>;
}

export function ContentFieldControl({ field, id, value, onChange, disabled }: {
    field: ContentFieldDefinition; id: string; value: string; onChange: (next: string) => void; disabled: boolean;
}) {
    const text = useInterfaceText();
    const locale = useInterfaceLocale();
    const unset = text("admin.content.editor.unset");
    if (field.type === "textarea") return <Textarea id={id} rows={4} value={value} onChange={event => onChange(event.target.value)} disabled={disabled} />;
    if (field.type === "boolean") {
        return (
            <Select value={value || UNSET} onValueChange={next => onChange(next === UNSET ? "" : next)} disabled={disabled}>
                <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                    <SelectItem value={UNSET}>{unset}</SelectItem>
                    <SelectItem value="true">{text("admin.content.editor.yes")}</SelectItem>
                    <SelectItem value="false">{text("admin.content.editor.no")}</SelectItem>
                </SelectContent>
            </Select>
        );
    }
    if (field.type === "select") {
        return (
            <Select value={value || UNSET} onValueChange={next => onChange(next === UNSET ? "" : next)} disabled={disabled}>
                <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                    {!field.required && <SelectItem value={UNSET}>{unset}</SelectItem>}
                    {(field.options ?? []).map(option => <SelectItem key={option.key} value={option.key}>{contentLabel(option.label, locale)}</SelectItem>)}
                </SelectContent>
            </Select>
        );
    }
    return (
        <Input
            id={id}
            type={field.type === "number" ? "number" : field.type === "date" ? "date" : field.type === "link" ? "url" : "text"}
            step={field.type === "number" ? "any" : undefined}
            maxLength={field.type === "text" ? field.maxLength : undefined}
            placeholder={field.type === "link" ? "https://" : undefined}
            value={value}
            onChange={event => onChange(event.target.value)}
            disabled={disabled}
        />
    );
}
