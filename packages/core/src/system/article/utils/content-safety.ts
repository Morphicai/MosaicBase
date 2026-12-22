import { BadRequestException } from "@nestjs/common";
import sanitizeHtml from "sanitize-html";

import { cleanContentHtml } from "@mosaic-base/content-engine/server";

export function cleanArticleHtml(content: string, metadata?: NonNullable<Parameters<typeof cleanContentHtml>[1]>["metadata"]): string {
    if (Buffer.byteLength(content, "utf8") > 1024 * 1024) {
        throw new BadRequestException("文章正文不能超过 1 MB");
    }
    return cleanContentHtml(content, { metadata });
}

export function cleanCoverImages(images: string[]): string[] {
    if (
        !images.every(
            (url) => typeof url === "string" && /^(https?:\/\/|\/(?!\/))/.test(url) && !/[\x00-\x1f\\]/.test(url),
        )
    ) {
        throw new BadRequestException("封面必须使用 HTTP(S) 或站内图片地址");
    }
    return images;
}

/** Inspect actual HTML attributes; escaped examples inside pre/code are ordinary text. */
export function articleMediaUrls(content: string, covers: string[] = [], imagesOnly = false): string[] {
    const urls = [...covers];
    const collect = (tagName: string, attribs: Record<string, string>) => {
        const value = tagName === "img" ? attribs.src : attribs.href;
        if (value) urls.push(value);
        return { tagName, attribs };
    };
    sanitizeHtml(content, { allowedTags: ["img", "a"], allowedAttributes: { img: ["src"], a: ["href"] },
        transformTags: imagesOnly ? { img: collect } : { img: collect, a: collect } });
    return urls;
}
