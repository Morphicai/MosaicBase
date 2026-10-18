import { BadRequestException } from "@nestjs/common";
import sanitizeHtml from "sanitize-html";

/** Stored content is safe for both the public renderer and authenticated previews. */
export function cleanArticleHtml(content: string): string {
    if (Buffer.byteLength(content, "utf8") > 1024 * 1024) {
        throw new BadRequestException("文章正文不能超过 1 MB");
    }
    return sanitizeHtml(content, {
        allowedTags: [
            "p",
            "br",
            "h1",
            "h2",
            "h3",
            "h4",
            "blockquote",
            "pre",
            "code",
            "strong",
            "em",
            "u",
            "s",
            "ol",
            "ul",
            "li",
            "a",
            "img",
            "span",
        ],
        allowedAttributes: {
            a: ["href", "title", "rel"],
            img: ["src", "alt", "width", "height"],
            li: ["data-list"],
            "*": ["class"],
        },
        allowedClasses: {
            "*": [
                "ql-align-center",
                "ql-align-right",
                "ql-align-justify",
                "ql-indent-1",
                "ql-indent-2",
                "ql-indent-3",
                "ql-syntax",
            ],
        },
        allowedSchemes: ["https", "http", "mailto", "tel"],
        allowedSchemesByTag: { img: ["https", "http"] },
        allowProtocolRelative: false,
        transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer" }) },
    });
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
export function articleMediaUrls(content: string, covers: string[] = []): string[] {
    const urls = [...covers];
    const collect = (tagName: string, attribs: Record<string, string>) => {
        const value = tagName === "img" ? attribs.src : attribs.href;
        if (value) urls.push(value);
        return { tagName, attribs };
    };
    sanitizeHtml(content, { allowedTags: ["img", "a"], allowedAttributes: { img: ["src"], a: ["href"] }, transformTags: { img: collect, a: collect } });
    return urls;
}
