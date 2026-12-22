import sanitizeHtml from "sanitize-html";

/** Stored content is safe for both the public renderer and authenticated previews. */
type ArticleMetadataTransform = (tag: string, attrs: Record<string, string>) => { tagName: string; attribs: Record<string, string>; text?: string };

export function cleanContentHtml(content: string, options: {
    images?: boolean;
    metadata?: "preserve" | { span: ArticleMetadataTransform; img: ArticleMetadataTransform };
} = {}): string {
    const { images = true, metadata } = options;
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
            "table",
            "caption",
            "thead",
            "tbody",
            "tfoot",
            "tr",
            "th",
            "td",
            "strong",
            "em",
            "u",
            "s",
            "ol",
            "ul",
            "li",
            "a",
            ...(images ? ["img"] : []),
            "span",
        ],
        allowedAttributes: {
            a: ["href", "title", "rel"],
            img: ["src", "alt", "width", "height", ...(metadata === "preserve" ? ["data-mosaic-metadata"] : [])],
            span: metadata === "preserve" ? ["data-mosaic-metadata"] : [],
            li: ["data-list"],
            th: ["scope", "colspan", "rowspan"],
            td: ["colspan", "rowspan"],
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
        transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer" }),
            ...(metadata && metadata !== "preserve" ? metadata : {}) },
    });
}
