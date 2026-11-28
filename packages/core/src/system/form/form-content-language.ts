import { BadRequestException } from "@nestjs/common";
import { canonicalLanguageTag } from "@mosaic-base/site-contract";
import { FormSchema } from "./schema-validator";

type FieldText = { label?: string; placeholder?: string };

export type FormTranslations = Record<string, {
    name?: string;
    title?: string;
    fields?: Record<string, FieldText>;
}>;

function invalid(message: string): never {
    throw new BadRequestException({ code: "FORM_TRANSLATION_INVALID", message });
}

function object(input: unknown, message: string): Record<string, unknown> {
    if (!input || typeof input !== "object" || Array.isArray(input)) invalid(message);
    return input as Record<string, unknown>;
}

function text(input: unknown, key: string, empty = false): string | undefined {
    if (input === undefined) return undefined;
    if (typeof input !== "string" || (!empty && !input.trim())) invalid(`翻译的 ${key} 必须是文字`);
    return input;
}

export function formTranslations(input: unknown, schema: FormSchema, removeOrphans = false): FormTranslations | undefined {
    if (input === undefined) return undefined;
    const translated = object(input, "translations 必须是按语言标记索引的对象");
    const fieldKeys = new Set(schema.fields.map(field => field.key));
    const normalized: FormTranslations = {};
    for (const [tag, value] of Object.entries(translated)) {
        const language = canonicalLanguageTag(tag);
        if (!language || Object.hasOwn(normalized, language)) invalid(`表单翻译语言无效或重复: ${tag}`);
        const body = object(value, `表单翻译 ${language} 必须是对象`);
        if (Object.keys(body).some(key => !["name", "title", "fields"].includes(key))) invalid("表单翻译只支持名称、标题和字段文案");
        const name = text(body.name, "name");
        const title = text(body.title, "title");
        if (name?.trim().length > 100) invalid("表单翻译名称最多 100 个字符");
        const fields: [string, FieldText][] = [];
        const translatedFields = body.fields === undefined ? {} : object(body.fields, "翻译 fields 必须是对象");
        for (const [key, field] of Object.entries(translatedFields)) {
            if (!fieldKeys.has(key)) {
                if (removeOrphans) continue;
                invalid(`不能翻译未声明的字段: ${key}`);
            }
            const copy = object(field, `字段 ${key} 的翻译必须是对象`);
            if (Object.keys(copy).some(property => !["label", "placeholder"].includes(property))) invalid("表单字段翻译只支持标签和占位文字");
            const label = text(copy.label, `${key}.label`);
            const placeholder = text(copy.placeholder, `${key}.placeholder`, true);
            fields.push([key, { label, placeholder }]);
        }
        normalized[language] = { name: name?.trim(), title, fields: Object.fromEntries(fields) };
    }
    return normalized;
}

export function localizedForm(form: { name: string; schemaJson: FormSchema; translations?: FormTranslations }, language: string) {
    const translated = form.translations?.[language];
    if (!translated) return { name: form.name, schemaJson: form.schemaJson };
    const fields = translated.fields;
    return {
        name: translated.name ?? form.name,
        schemaJson: {
            ...form.schemaJson,
            title: translated.title ?? form.schemaJson.title,
            fields: form.schemaJson.fields.map(field => {
                const copy = fields && Object.hasOwn(fields, field.key) ? fields[field.key] : undefined;
                return { ...field, label: copy?.label ?? field.label, placeholder: copy?.placeholder ?? field.placeholder };
            }),
        },
    };
}
