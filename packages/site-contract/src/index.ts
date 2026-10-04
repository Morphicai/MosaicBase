export interface SiteLink {
    label: string;
    href: string;
}
export interface SiteConfig {
    name: string;
    description: string;
    publicUrl: string;
    logoUrl: string;
    home: {
        eyebrow: string;
        title: string;
        description: string;
        imageUrl: string;
        action: SiteLink;
        highlights: { title: string; description: string }[];
    };
    navigation: SiteLink[];
    footer: { text: string; links: SiteLink[] };
    seo: { title: string; description: string; imageUrl: string };
}
export function defaultSiteConfig(
    publicUrl = "http://localhost:8086",
): SiteConfig {
    return {
        name: "Morphix",
        description: "A place for your stories.",
        publicUrl,
        logoUrl: "",
        home: {
            eyebrow: "A NEW CHAPTER",
            title: "Ideas deserve a home.",
            description:
                "Stories, notes and discoveries. Published in your own space.",
            imageUrl: "",
            action: { label: "Explore the journal", href: "/blog" },
            highlights: [],
        },
        navigation: [
            { label: "Home", href: "/" },
            { label: "Journal", href: "/blog" },
        ],
        footer: {
            text: "Stories worth sharing.",
            links: [{ label: "Journal", href: "/blog" }],
        },
        seo: { title: "", description: "", imageUrl: "/social-preview.png" },
    };
}
function record(
    value: unknown,
    fields: string[],
    path: string,
): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw Error(`${path} must be an object`);
    const data = value as Record<string, unknown>;
    const unknown = Object.keys(data).filter((key) => !fields.includes(key));
    if (unknown.length)
        throw Error(`${path} contains unknown fields: ${unknown.join(", ")}`);
    return data;
}
function text(
    value: unknown,
    path: string,
    max: number,
    required = false,
): string {
    if (
        typeof value !== "string" ||
        value.length > max ||
        (required && !value.trim())
    )
        throw Error(
            `${path} must be ${required ? "non-empty " : ""}text (max ${max})`,
        );
    return value.trim();
}
export function safeSiteUrl(
    value: unknown,
    path: string,
    image = false,
): string {
    const url = text(value, path, 500);
    if (!url && image) return "";
    if (/[\x00-\x20\\]/.test(url))
        throw Error(`${path} contains invalid URL characters`);
    if (/^\/(?!\/)/.test(url)) return url;
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw Error(`${path} must be a site path or HTTP(S) URL`);
    }
    const protocols = image
        ? ["http:", "https:"]
        : ["http:", "https:", "mailto:", "tel:"];
    if (
        !protocols.includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
    )
        throw Error(`${path} uses an unsafe URL`);
    return url;
}
function link(value: unknown, path: string): SiteLink {
    const data = record(value, ["label", "href"], path);
    return {
        label: text(data.label, path + ".label", 80, true),
        href: safeSiteUrl(data.href, path + ".href"),
    };
}
function links(value: unknown, path: string): SiteLink[] {
    if (!Array.isArray(value) || value.length > 10)
        throw Error(`${path} must contain up to 10 links`);
    return value.map((item, i) => link(item, `${path}.${i}`));
}
/** A fresh object with only known public fields; no framework or browser state. */
export function parseSiteConfig(value: unknown): SiteConfig {
    const data = record(
        value,
        [
            "name",
            "description",
            "publicUrl",
            "logoUrl",
            "home",
            "navigation",
            "footer",
            "seo",
        ],
        "site",
    );
    const publicUrl = safeSiteUrl(data.publicUrl, "site.publicUrl", true);
    let base: URL;
    try {
        base = new URL(publicUrl);
    } catch {
        throw Error("site.publicUrl must be a full HTTP(S) origin");
    }
    if (
        !["http:", "https:"].includes(base.protocol) ||
        base.pathname !== "/" ||
        base.search ||
        base.hash
    )
        throw Error(
            "site.publicUrl must be a full HTTP(S) origin without path or query",
        );
    const home = record(
        data.home,
        ["eyebrow", "title", "description", "imageUrl", "action", "highlights"],
        "site.home",
    );
    if (!Array.isArray(home.highlights) || home.highlights.length > 6)
        throw Error("site.home.highlights must contain up to 6 entries");
    const footer = record(data.footer, ["text", "links"], "site.footer"),
        seo = record(
            data.seo,
            ["title", "description", "imageUrl"],
            "site.seo",
        );
    return {
        name: text(data.name, "site.name", 120, true),
        description: text(data.description, "site.description", 500),
        publicUrl: base.origin,
        logoUrl: safeSiteUrl(data.logoUrl, "site.logoUrl", true),
        home: {
            eyebrow: text(home.eyebrow, "site.home.eyebrow", 80),
            title: text(home.title, "site.home.title", 200, true),
            description: text(home.description, "site.home.description", 1000),
            imageUrl: safeSiteUrl(home.imageUrl, "site.home.imageUrl", true),
            action: link(home.action, "site.home.action"),
            highlights: home.highlights.map((item, i) => {
                const row = record(
                    item,
                    ["title", "description"],
                    `site.home.highlights.${i}`,
                );
                return {
                    title: text(row.title, "highlight.title", 120, true),
                    description: text(
                        row.description,
                        "highlight.description",
                        500,
                    ),
                };
            }),
        },
        navigation: links(data.navigation, "site.navigation"),
        footer: {
            text: text(footer.text, "site.footer.text", 1000),
            links: links(footer.links, "site.footer.links"),
        },
        seo: {
            title: text(seo.title, "site.seo.title", 200),
            description: text(seo.description, "site.seo.description", 500),
            imageUrl: safeSiteUrl(seo.imageUrl, "site.seo.imageUrl", true),
        },
    };
}
