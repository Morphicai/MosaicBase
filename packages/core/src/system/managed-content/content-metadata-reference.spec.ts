import type { ContentReferenceField, MetadataReference } from "@mosaic-base/site-contract";
import { resolveReferencePlans } from "../metadata/content-reference-reader";
import { normalizeContentReferenceValue } from "../metadata/content-reference-values";
import { groupOf, type MetadataGroup } from "../metadata/metadata-values";

const policy = { enabledLanguages: ["en-US", "zh-CN"], defaultLanguage: "en-US" };
const group = "event.shared";
const published: MetadataGroup = {
    title: "Workshop",
    public: true,
    fields: {
        label: { type: "text", localized: true, public: true },
        count: { type: "text", public: true },
        zero: { type: "number", public: true },
        available: { type: "boolean", public: true },
        details: { type: "text", public: false },
    },
    shared: { count: "50", zero: 0, available: false, details: "private" },
    localized: { "en-US": { label: "<Workshop & talks>" } },
};

const ref = (field: string, scope: MetadataReference["scope"] = "shared", language?: string): MetadataReference =>
    ({ kind: "ref", scope, group, field, ...(language && { language }) });

describe("content metadata references", () => {
    it("resolves a version once across values, retaining false, zero and ordinary text", async () => {
        const fields: Record<string, ContentReferenceField> = {
            count: { type: "number" }, zero: { type: "text" }, available: { type: "boolean" },
            label: { type: "text" }, url: { type: "link" }, literal: { type: "text" }, body: { type: "richText" },
        };
        const values = {
            count: ref("count"), zero: ref("zero"), available: ref("available"),
            label: { kind: "text", parts: ["Join ", ref("label")] },
            url: { kind: "url", base: "/signup?lang=zh#book", path: [ref("label")], query: { count: ref("count") } },
            literal: "{{event.shared.label}}",
            body: `<p>Join <span data-mosaic-metadata="${group}:label">Label</span></p>`,
        };
        const load = jest.fn(async () => [{ address: `groups/shared/${group}`, version: 7, content: published }]);
        const [first, second] = await resolveReferencePlans([
            { locale: "zh-CN", fields, values }, { locale: "en-US", fields, values },
        ], policy, load, async () => null, async () => true);

        expect(load).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledWith([`groups/shared/${group}`]);
        expect(first.data).toEqual({
            count: 50, zero: "0", available: false, label: "Join <Workshop & talks>",
            url: "/signup/%3CWorkshop%20%26%20talks%3E?lang=zh&count=50#book",
            literal: "{{event.shared.label}}",
            body: "<p>Join <span>&lt;Workshop &amp; talks&gt;</span></p>",
        });
        expect(first.data).toEqual(second.data);
        expect(first.fieldLocales.label).toBe("en-US");
        expect(first.pins.map(pin => pin.version)).toEqual([7]);
    });

    it("keeps fixed languages exact and hides source visibility from other audiences", async () => {
        const fields: Record<string, ContentReferenceField> = {
            pinned: { type: "text" }, foreign: { type: "text" }, privateField: { type: "text" },
        };
        const values = { pinned: ref("label", "shared", "zh-CN"), foreign: ref("details", "app:other"),
            privateField: ref("details") };
        const result = await resolveReferencePlans([
            { locale: "zh-CN", fields, values },
            { locale: "zh-CN", fields, values, audience: { appKey: "other" } },
        ], policy, async () => [
            { address: `groups/shared/${group}`, version: 7, content: published },
            { address: `groups/app:other/${group}`, version: 8, content: { ...published, public: false } },
        ], async () => null, async () => true);

        expect(result[0].data).toEqual({});
        expect(Object.keys(result[0].issues).sort()).toEqual(["foreign", "pinned", "privateField"]);
        expect(result[1].data).toEqual({ foreign: "private" });
        expect(result[1].pins.map(pin => pin.version)).toEqual([8]);
    });

    it("treats metadata source values as terminal even when they resemble references", async () => {
        const input = {
            title: "Workshop", public: true,
            fields: {
                count: { type: "number", public: true },
                label: { type: "text", public: true },
                body: { type: "richText", public: true },
            },
            shared: {
                count: 50,
                label: "{{event.shared.label}}",
                body: `<p><span data-mosaic-metadata="${group}:body">Workshop</span></p>`,
            },
        };
        const normalize = (shared: Record<string, unknown>) =>
            groupOf({ ...input, shared }, policy.enabledLanguages, policy.defaultLanguage, true);
        expect(() => normalize({ ...input.shared, count: ref("count") })).toThrow("Expected a finite number");

        const load = jest.fn(async () => [{
            address: `groups/shared/${group}`, version: 7, content: normalize(input.shared),
        }]);
        const [result] = await resolveReferencePlans([{
            locale: "en-US",
            fields: { label: { type: "text" }, body: { type: "richText" } },
            values: { label: ref("label"), body: ref("body") },
        }], policy, load, async () => null, async () => true);

        expect(result.issues).toEqual({});
        expect(result.data).toEqual({ label: "{{event.shared.label}}", body: "<p><span>Workshop</span></p>" });
        expect(load).toHaveBeenCalledTimes(1);
    });

    it("rejects wrong target shapes, escaped path boundaries and disallowed address policies", async () => {
        expect(() => normalizeContentReferenceValue({ kind: "text", parts: [ref("count")] }, { type: "number" }))
            .toThrow("Text fragments");
        expect(() => normalizeContentReferenceValue({ kind: "url", base: "http://example.com", path: [] },
            { type: "link", httpsOnly: true })).toThrow("HTTPS");
        expect(() => normalizeContentReferenceValue({ kind: "ref", group, field: "count", scope: "shared", render: "html" },
            { type: "text" })).toThrow("Unknown field");
        const [result] = await resolveReferencePlans([{ locale: "en-US", fields: { url: { type: "link" } },
            values: { url: { kind: "url", base: "/signup", path: [".."] } } }], policy, async () => [], async () => null, async () => true);
        expect(result.issues.url).toMatch("path segment");
        expect(result.data).toEqual({});
    });
});
