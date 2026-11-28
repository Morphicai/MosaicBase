import { resolveSiteConfig, type SiteConfig } from "@mosaic-base/site-contract";
import { extensionReferenceFields, extensionReferenceValues, nativeReferencePlan, referenceValue, type NativeReferences } from "../content-engine/native-field-references";
import type { ExtensionState, ExtensionValues } from "../content-engine/system-content-models";
import type { ContentReferenceField } from "../metadata/metadata-values";

const sharedFields: Record<string, ContentReferenceField> = {
    logoUrl: { type: "image", storage: "url" },
    "seo.imageUrl": { type: "image", storage: "url" },
};
const localizedFields: Record<string, ContentReferenceField> = {
    name: { type: "text", required: true, maxLength: 120 },
    description: { type: "text", maxLength: 500 },
    "seo.title": { type: "text", maxLength: 200 },
    "seo.description": { type: "text", maxLength: 500 },
};

export function siteReferenceFields(config: SiteConfig): Record<string, ContentReferenceField> {
    return { ...sharedFields,
        ...Object.fromEntries(Object.keys(config.copy).flatMap(locale =>
            Object.entries(localizedFields).map(([field, schema]) => [`copy.${locale}.${field}`, schema]))) };
}

export function siteReferencePlans(config: SiteConfig, extensions: ExtensionState, references: NativeReferences = {}, extensionValues?: ExtensionValues) {
    const fields = { ...siteReferenceFields(config), ...extensionReferenceFields(extensions) };
    const values = { ...references, ...extensionReferenceValues(extensionValues) };
    const shared = Object.fromEntries(Object.entries(values).filter(([path]) => !path.startsWith("copy.")));
    const localized = config.enabledLanguages.map(locale => nativeReferencePlan(fields,
        Object.fromEntries(Object.entries(values).filter(([path]) => path.startsWith(`copy.${locale}.`))), locale));
    return { shared: { ...nativeReferencePlan(fields, shared, config.defaultLanguage), useDefaultLocale: true }, localized };
}

export function withSiteReferences(config: SiteConfig, language: string | undefined, values: NativeReferences, effective: NativeReferences) {
    const site = resolveSiteConfig(config, language);
    const path = `copy.${site.language}.`;
    return {
        ...site,
        name: referenceValue(values, effective, path + "name", site.name, ""),
        description: referenceValue(values, effective, path + "description", site.description, ""),
        logoUrl: referenceValue(values, effective, "logoUrl", site.logoUrl, ""),
        seo: {
            title: referenceValue(values, effective, path + "seo.title", site.seo.title, ""),
            description: referenceValue(values, effective, path + "seo.description", site.seo.description, ""),
            imageUrl: referenceValue(values, effective, "seo.imageUrl", site.seo.imageUrl, ""),
        },
    };
}
