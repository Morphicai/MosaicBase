import Ajv, { ValidateFunction } from "ajv";
import { CONTENT_FIELD_TYPES } from "./managed-content.types";
import { invalid } from "./managed-content.errors";

const ajv = new Ajv({ allErrors: false, strict: false });
const validators = new Map<Record<string, unknown>, ValidateFunction>();
const localizedText = { type: "object", additionalProperties: { type: "string" } } as const;
const requiredLocalizedText = { ...localizedText, minProperties: 1 } as const;
const revision = { type: "integer", minimum: 0 } as const;

/** Structural contract shared by management APIs and MCP; locale/business rules remain in the engine. */
export const ContentModelDefinitionSchema: Record<string, unknown> = {
    type: "object", additionalProperties: false,
    properties: {
        kind: { type: "string", enum: ["singleton", "multiple"] },
        modelKey: { type: "string", minLength: 3, maxLength: 60 },
        label: requiredLocalizedText,
        menu: {
            type: "object", additionalProperties: false,
            properties: {
                group: { type: "string" }, groupLabel: localizedText, order: { type: "integer", minimum: 0, maximum: 9999 },
                showInSidebar: { type: "boolean" }, icon: { type: "string" },
            },
        },
        listColumns: { type: "array", maxItems: 6, uniqueItems: true, items: { type: "string" } },
        fields: {
            type: "array", minItems: 1, maxItems: 40,
            items: {
                type: "object", additionalProperties: false,
                properties: {
                    key: { type: "string" }, type: { type: "string", enum: [...CONTENT_FIELD_TYPES] }, label: requiredLocalizedText,
                    localized: { type: "boolean" }, required: { type: "boolean" }, public: { type: "boolean" }, filterable: { type: "boolean" },
                    options: { type: "array", maxItems: 60, items: {
                        type: "object", additionalProperties: false, properties: { key: { type: "string" }, label: requiredLocalizedText }, required: ["key", "label"],
                    } },
                    maxLength: { type: "integer", minimum: 1 },
                },
                required: ["key", "type", "label"],
            },
        },
    },
    required: ["kind", "label", "fields"],
};

export const ContentRecordValuesSchema: Record<string, unknown> = {
    type: "object", additionalProperties: false,
    properties: {
        shared: { type: "object" },
        localized: { type: "object", additionalProperties: { type: "object" } },
    },
    required: ["shared", "localized"],
};

export const ContentRevisionSchema = revision;
export const ContentModelKeySchema = { type: "string", minLength: 3, maxLength: 60 } as const;
export const ContentRecordKeySchema = { type: "string", minLength: 1, maxLength: 100 } as const;

export function assertContentContract(schema: Record<string, unknown>, value: unknown): void {
    let validate = validators.get(schema);
    if (!validate) {
        validate = ajv.compile(schema);
        validators.set(schema, validate);
    }
    if (!validate(value)) {
        const detail = validate.errors?.[0];
        throw invalid("CONTENT_INPUT_INVALID", `输入契约校验失败：${detail?.instancePath || "/"} ${detail?.message || "invalid"}`, { path: detail?.instancePath || "/", keyword: detail?.keyword });
    }
}

export function validateContentModelDefinition(value: unknown): void {
    assertContentContract(ContentModelDefinitionSchema, value);
}

export function validateContentRecordValues(value: unknown): void {
    assertContentContract(ContentRecordValuesSchema, value);
}
