import { toContentField } from "@mosaic-base/content-engine";
import { activationConflict, applyRecordPatch, validateDefinition, validateModelFields } from "./managed-content.definition";

const locales = { defaultLanguage: "en", enabledLanguages: ["en", "zh-CN"] };
const label = { en: "Plan", "zh-CN": "方案" };
const plan = {
    key: "plan", type: "select", label, public: true, filterable: true,
    options: [{ key: "monthly", label: { en: "Monthly", "zh-CN": "月付" } }],
};

describe("shared content field adapter", () => {
    it("retains enum labels and permits exact filtering only on public shared enums", () => {
        const [field] = validateModelFields([plan], locales);
        expect(toContentField(field)).toMatchObject({
            kind: "enum", enumValues: ["monthly"], enumLabels: { monthly: plan.options[0].label }, filterable: true,
        });
        expect(() => validateModelFields([{ ...plan, public: false }], locales)).toThrow("filterable");
        expect(() => validateModelFields([{ key: "note", label, type: "text", public: true, filterable: true }], locales))
            .toThrow("filterable");
    });

    it("normalizes numeric form strings before scalar validation", () => {
        const definition = validateDefinition({
            modelKey: "plans", kind: "multiple", label, fields: [{ key: "count", type: "number", label }],
        }, locales);
        const result = applyRecordPatch({
            definition, current: null, locales, patch: { shared: { count: " 42 " } },
        });
        expect(result.content.shared.count).toBe(42);
    });

    it("keeps the existing CMS error when a private field is exposed", () => {
        const model = validateDefinition({
            modelKey: "plans", kind: "multiple", label, fields: [{ key: "note", type: "text", label }],
        }, locales);
        const candidate = { ...model, fields: model.fields.map(field => ({ ...field, public: true })) };
        expect(activationConflict(model, candidate)).toMatchObject({ failureCode: "CONTENT_FIELD_BECOMES_PUBLIC" });
    });
});
