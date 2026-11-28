import sanitizeHtml from "sanitize-html";
import { canonicalLanguageTag } from "@mosaic-base/site-contract";
import { cleanArticleHtml } from "../article/utils/content-safety";
import { check, keyOf, MetadataProjection } from "./metadata-values";
import type { ContentReferenceFields } from "./content-reference-values";
import type { MetadataReference } from "@mosaic-base/site-contract";

export const ARTICLE_METADATA_ATTRIBUTE = "data-mosaic-metadata";

type ArticleReference = { group: string; field: string; image: boolean; language?: string };

export function articleReferences(html: string) {
    const slots = new Map<string, string>();
    const references: Record<string, ArticleReference> = {};
    if (!html.includes(ARTICLE_METADATA_ATTRIBUTE)) return { slots, references };
    const collect = (tag: string, attrs: Record<string, string>) => {
        const marker = attrs[ARTICLE_METADATA_ATTRIBUTE];
        if (!marker || slots.has(marker)) return { tagName: tag, attribs: attrs };
        const [group, field, conversion, language, ...extra] = marker.split(":");
        keyOf(group);
        check(!extra.length && /^[a-z][a-zA-Z0-9_-]{0,63}$/.test(field || ""), "Invalid article metadata marker");
        check(slots.size < 32, "At most 32 metadata positions per article");
        check(!conversion || (tag === "img" ? conversion === "image" : ["text", "formatNumber", "formatBoolean", "formatDate"].includes(conversion)),
            "Invalid article metadata position");
        const requested = language && language !== "follow" ? canonicalLanguageTag(language) : undefined;
        check(!language || language === "follow" || requested, "Invalid metadata language");
        const name = "slot" + slots.size;
        slots.set(marker, name);
        references[name] = { group, field, image: tag === "img", language: requested };
        return { tagName: tag, attribs: attrs };
    };
    sanitizeHtml(html, { transformTags: { span: collect, img: collect } });
    return { slots, references };
}

export function inlineContentValues(html: string) {
    const { slots, references } = articleReferences(html);
    const fields: ContentReferenceFields = {};
    const values: Record<string, MetadataReference> = {};
    for (const [slot, reference] of Object.entries(references)) {
        fields[slot] = { type: reference.image ? "image" : "text", required: true };
        const { group, field, language } = reference;
        values[slot] = { kind: "ref", scope: "shared", group, field, ...(language && { language }) };
    }
    return { slots, fields, values };
}

export function renderArticleMetadata(html: string, slots: Map<string, string>, projected: MetadataProjection) {
    if (!slots.size) return html;
    const transform = (tagName: string, attrs: Record<string, string>) => {
        const marker = attrs[ARTICLE_METADATA_ATTRIBUTE];
        if (!marker) return { tagName, attribs: attrs };
        const value = projected.values[slots.get(marker)];
        if (tagName === "img" && value && typeof value === "object" && "url" in value) {
            return { tagName, attribs: { src: String(value.url), alt: attrs.alt || "" } };
        }
        return { tagName: "span", attribs: {}, text: typeof value === "string" ? value : "" };
    };
    return cleanArticleHtml(html, { span: transform, img: transform });
}
