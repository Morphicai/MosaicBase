import { BadRequestException } from "@nestjs/common";
import { isContentReferenceValue } from "@mosaic-base/site-contract";
import { extensionReferenceFields, extensionReferenceValues, nativeReferencePlan, nativeReferences, referenceValue, type NativeReferences } from "../content-engine/native-field-references";
import type { ExtensionState } from "../content-engine/system-content-models";
import type { ContentReferenceField } from "../metadata/metadata-values";
import type { ArticleSnapshot } from "./article-content.store";
import { cleanCoverImages } from "./utils/content-safety";

const body = { type: "richText", required: true, maxLength: 1024 * 1024 } as const;
const image = { type: "image", storage: "url" } as const;
const scalarFields: Record<string, ContentReferenceField> = {
    title: { type: "text", required: true, maxLength: 200 },
    summary: { type: "text" },
    content: body,
    seoTitle: { type: "text", maxLength: 200 },
    seoDescription: { type: "text" },
    seoKeywords: { type: "text", maxLength: 500 },
};

export const articleReferenceConsumer = (id: number, draft = false) => `${draft ? "article-drafts" : "articles"}/${id}`;

function articleFields(covers: number) {
    return { ...scalarFields, coverImages: { type: "list", maxItems: covers, items: image } as const,
        ...Object.fromEntries(Array.from({ length: covers }, (_, index) => [`coverImages.${index}`, image])) };
}

export function articleReferences(input: unknown, maximum = 20) {
    const values = nativeReferences(input, articleFields(maximum));
    if (values && Object.hasOwn(values, "coverImages") && Object.keys(values).some(path => path.startsWith("coverImages."))) {
        throw new BadRequestException("ARTICLE_COVER_REFERENCES_INVALID");
    }
    if (Array.isArray(values?.coverImages)) cleanCoverImages(values.coverImages.filter(value => !isContentReferenceValue(value)));
    return values;
}

export function directCoverImageUrls(snapshot: ArticleSnapshot): string[] {
    const mixed = snapshot.metadataReferences?.coverImages;
    return [...(snapshot.coverImages?.filter(Boolean) ?? []),
        ...(Array.isArray(mixed) ? mixed.filter(value => typeof value === "string") : [])];
}

export function articleReferencePlan(snapshot: ArticleSnapshot, extensions: ExtensionState, maxCoverImages: number, draft = false) {
    const values = {
        ...snapshot.metadataReferences,
        ...extensionReferenceValues(snapshot.extensions),
    };
    if (!Object.hasOwn(values, "content") && snapshot.content?.includes("data-mosaic-metadata")) values.content = snapshot.content;
    return { ...nativeReferencePlan({ ...articleFields(maxCoverImages), ...extensionReferenceFields(extensions) }, values,
        snapshot.language, draft ? ["title", "content"] : ["title", "summary"]), enforce: !draft };
}

export function projectArticleReferences(snapshot: ArticleSnapshot, values: NativeReferences, effective: NativeReferences) {
    const coverImages = Object.hasOwn(values, "coverImages")
        ? referenceValue(values, effective, "coverImages", snapshot.coverImages, [])
        : (snapshot.coverImages ?? []).flatMap((value, index) => {
            const url = referenceValue(values, effective, `coverImages.${index}`, value, "");
            return url ? [url] : [];
        });
    const fields = {
        title: referenceValue(values, effective, "title", snapshot.title, ""),
        summary: referenceValue(values, effective, "summary", snapshot.summary, null),
        content: referenceValue(values, effective, "content", snapshot.content, ""),
        seoTitle: referenceValue(values, effective, "seoTitle", snapshot.seoTitle, ""),
        seoDescription: referenceValue(values, effective, "seoDescription", snapshot.seoDescription, ""),
        seoKeywords: referenceValue(values, effective, "seoKeywords", snapshot.seoKeywords, ""),
    };
    return { ...snapshot, ...fields, coverImages };
}
