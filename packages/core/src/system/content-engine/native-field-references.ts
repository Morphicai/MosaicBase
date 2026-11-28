import { BadRequestException } from "@nestjs/common";
import type { ContentReferenceField } from "../metadata/metadata-values";
import { InvalidMetadata } from "../metadata/metadata-values";
import { normalizeContentReferenceValue, referencesForValue } from "../metadata/content-reference-values";
import { isContentReferenceValue } from "@mosaic-base/site-contract";
import { systemExtensionReferenceFields, type ExtensionState, type ExtensionValues } from "./system-content-models";

export type NativeReferences = Record<string, unknown>;

export function nativeReferences(input: unknown, fields: Record<string, ContentReferenceField>): NativeReferences | undefined {
    if (input === undefined) return undefined;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new BadRequestException("CONTENT_REFERENCES_INVALID");
    }
    return Object.fromEntries(Object.entries(input).map(([path, value]) => {
        if (!Object.hasOwn(fields, path)) throw new BadRequestException({ code: "CONTENT_REFERENCE_FIELD_INVALID", path });
        try {
            if (!isContentReferenceValue(value) && !(fields[path].type === "list" && Array.isArray(value))) {
                throw new InvalidMetadata("Expected a structured metadata reference");
            }
            const normalized = normalizeContentReferenceValue(value, fields[path]);
            if (!referencesForValue(normalized, fields[path]).length) throw new InvalidMetadata("Expected a metadata reference");
            return [path, normalized];
        } catch (error) {
            if (!(error instanceof InvalidMetadata)) throw error;
            throw new BadRequestException({ code: "CONTENT_REFERENCE_INVALID", path, message: error.message });
        }
    }));
}

export function nativeReferencePlan(fields: Record<string, ContentReferenceField>, values: NativeReferences = {}, locale: string, queryKeys?: string[]) {
    const paths = Object.keys(values).filter(path => Object.hasOwn(fields, path));
    return { fields: Object.fromEntries(paths.map(path => [path, fields[path]])),
        values: Object.fromEntries(paths.map(path => [path, values[path]])), locale, queryKeys };
}

export function extensionReferenceFields(state: ExtensionState, publicOnly = true): Record<string, ContentReferenceField> {
    return Object.fromEntries(Object.entries(systemExtensionReferenceFields(state, publicOnly)).map(([key, field]) =>
        [`extensions.${key}`, field]));
}

export function extensionReferenceValues(values?: ExtensionValues | null): NativeReferences {
    return Object.fromEntries(Object.entries(values ?? {}).filter(([, value]) => isContentReferenceValue(value))
        .map(([key, value]) => [`extensions.${key}`, value]));
}

export function referenceValue<T>(values: NativeReferences, effective: NativeReferences, path: string, original: T, empty: T): T {
    return Object.hasOwn(values, path) ? (effective[path] as T ?? empty) : original;
}
