import type { ContentReferenceField } from "../metadata/metadata-values";
import type { ContentReferencePlan } from "../metadata/content-reference-store";
import { nativeReferencePlan, referenceValue, type NativeReferences } from "../content-engine/native-field-references";
import { localizedForm, type FormTranslations } from "./form-content-language";
import type { FormSchema } from "./schema-validator";

export interface FormDefinition {
    name: string;
    schemaJson: FormSchema;
    translations?: FormTranslations;
    metadataReferences?: NativeReferences;
}

function displayFields(schema: FormSchema) {
    const fields: Record<string, ContentReferenceField> = {
        name: { type: "text", required: true, maxLength: 100 },
        title: { type: "text" },
    };
    for (const field of schema.fields) {
        fields[`fields.${field.key}.label`] = { type: "text", required: true };
        fields[`fields.${field.key}.placeholder`] = { type: "text" };
    }
    return fields;
}

export function formReferenceFields(schema: FormSchema, languages: string[]): Record<string, ContentReferenceField> {
    const fields = displayFields(schema);
    return { ...fields, ...Object.fromEntries(languages.flatMap(locale =>
        Object.entries(fields).map(([path, field]) => [`translations.${locale}.${path}`, field]))) };
}

export function formReferenceLocales(references: NativeReferences | undefined) {
    return [...new Set(Object.keys(references ?? {}).filter(path => path.startsWith("translations.")).map(path => path.split(".")[1]))];
}

export function formTrackingPlan(form: FormDefinition, defaultLanguage: string): ContentReferencePlan {
    const fields = displayFields(form.schemaJson);
    const references = form.metadataReferences ?? {};
    const values = Object.fromEntries(Object.entries(references).filter(([path]) => Object.hasOwn(fields, path)));
    const locales = new Set([...Object.keys(form.translations ?? {}), ...formReferenceLocales(references)]);
    const localizedValues: Record<string, NativeReferences> = {};
    for (const locale of locales) {
        const copy = form.translations?.[locale];
        const bucket: NativeReferences = {};
        const set = (path: string, literal: string | undefined) => {
            const localizedPath = `translations.${locale}.${path}`;
            if (Object.hasOwn(references, localizedPath)) bucket[path] = references[localizedPath];
            else if (literal !== undefined) bucket[path] = null;
        };
        set("name", copy?.name);
        set("title", copy?.title);
        for (const field of form.schemaJson.fields) {
            set(`fields.${field.key}.label`, copy?.fields?.[field.key]?.label);
            set(`fields.${field.key}.placeholder`, copy?.fields?.[field.key]?.placeholder);
        }
        localizedValues[locale] = bucket;
    }
    return { fields, values, localizedValues, locale: defaultLanguage, eachEnabledLocale: true, fallbackToDefaultLocale: false };
}

export function formDisplay(form: FormDefinition, locale: string) {
    const localized = localizedForm(form, locale);
    const copy = form.translations?.[locale];
    const references = form.metadataReferences ?? {};
    const fields = displayFields(form.schemaJson);
    const selected: Record<string, string> = {};
    const choose = (path: string, translation: unknown) => {
        const localizedPath = `translations.${locale}.${path}`;
        if (Object.hasOwn(references, localizedPath)) selected[path] = localizedPath;
        else if (translation === undefined && Object.hasOwn(references, path)) selected[path] = path;
    };
    choose("name", copy?.name);
    choose("title", copy?.title);
    for (const field of form.schemaJson.fields) {
        const fieldCopy = copy?.fields?.[field.key];
        choose(`fields.${field.key}.label`, fieldCopy?.label);
        choose(`fields.${field.key}.placeholder`, fieldCopy?.placeholder);
    }
    const plan = nativeReferencePlan(
        Object.fromEntries(Object.entries(selected).map(([path, selectedPath]) => [selectedPath, fields[path]])),
        Object.fromEntries(Object.values(selected).map(path => [path, references[path]])),
        locale,
    );
    const project = (effective: NativeReferences) => {
        const display = (path: string, original: string, empty?: string) =>
            selected[path] === undefined ? original : referenceValue(references, effective, selected[path], original, empty);
        return {
            name: display("name", localized.name, ""),
            schemaJson: {
                ...localized.schemaJson,
                title: display("title", localized.schemaJson.title),
                fields: localized.schemaJson.fields.map(field => ({
                    ...field,
                    label: display(`fields.${field.key}.label`, field.label, ""),
                    placeholder: display(`fields.${field.key}.placeholder`, field.placeholder),
                })),
            },
        };
    };
    return { plan, project };
}
