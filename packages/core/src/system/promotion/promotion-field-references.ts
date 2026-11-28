import type { ContentReferenceField } from "../metadata/metadata-values";
import { ARTICLE_METADATA_ATTRIBUTE } from "../metadata/article-metadata";
import { nativeReferencePlan, referenceValue, type NativeReferences } from "../content-engine/native-field-references";

type PromotionTranslation = { title?: string; body?: string; actionLabel?: string };
export type PromotionContent = {
    actionHref?: string;
    note?: string;
    translations: Record<string, PromotionTranslation>;
    metadataReferences?: NativeReferences;
};

export function promotionReferenceFields(languages: string[]) {
    const fields: Record<string, ContentReferenceField> = { actionHref: { type: "link", maxLength: 500 } };
    for (const locale of languages) {
        const prefix = `translations.${locale}`;
        fields[`${prefix}.title`] = { type: "text", required: true, maxLength: 500 };
        fields[`${prefix}.body`] = { type: "richText", required: true, maxLength: 65536 };
        fields[`${prefix}.actionLabel`] = { type: "text", maxLength: 200 };
    }
    return fields;
}

export function promotionDisplay(content: PromotionContent, locale: string) {
    const localized = content.translations[locale] ?? {};
    const prefix = `translations.${locale}.`;
    const fields = promotionReferenceFields([locale]);
    const bindings = content.metadataReferences ?? {};
    const values = Object.fromEntries(Object.keys(fields).filter(path => Object.hasOwn(bindings, path)).map(path => [path, bindings[path]]));
    const hasBodyReference = Object.hasOwn(values, prefix + "body");
    if (!hasBodyReference && localized.body?.includes(ARTICLE_METADATA_ATTRIBUTE)) values[prefix + "body"] = localized.body;
    const plan = nativeReferencePlan(fields, values, locale);
    return {
        complete: Boolean((localized.title || Object.hasOwn(values, prefix + "title")) && (localized.body || hasBodyReference)),
        plan,
        project(effective: NativeReferences) {
            return {
                title: referenceValue(values, effective, prefix + "title", localized.title, ""),
                body: referenceValue(values, effective, prefix + "body", localized.body, ""),
                actionLabel: referenceValue(values, effective, prefix + "actionLabel", localized.actionLabel, undefined),
                actionHref: referenceValue(values, effective, "actionHref", content.actionHref, undefined),
                language: locale,
            };
        },
    };
}
