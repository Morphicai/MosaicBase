import { BRAND_NAME, BRAND_DESCRIPTION } from "@mosaic-base/brand";

/**
 * 站点配置契约：存储形状（`SiteConfig`）与公开形状（`ResolvedSiteConfig`）。
 *
 * 存储在 `op_sys_site.config`（`simple-json` 单列）里的是 `SiteConfig`——
 * 语言中立字段留在顶层，可运营文案按语言收进 `copy` 映射。对外发布时用
 * `resolveSiteConfig(config, language)` 摊平成 `ResolvedSiteConfig`，形状与
 * 本变更之前的扁平 `SiteConfig` 一致（外加 `language` / `copyMissing`），
 * 因此门户组件读 `site.name` 的写法不用改。
 *
 * 存储决策见 `openspec/changes/public-build-localization/design.md` D3。
 *
 * 「瘦身后」的形状（本变更）：`home` / `footer` / `navigation` 不再是
 * 站点配置的一部分——它们属于「首页内容」与「页脚内容」，与「站点通用配置」
 * 是不同的关注点。SiteConfig 现在只保留对每个访客都不变的字段
 * （`publicUrl` / `logoUrl` / `seo.imageUrl`）与按语言的简短文案
 * （`name` / `description` / `seo.title` / `seo.description`）。
 * 解析时旧 `home` / `footer` / `navigation` 键会被视为「未知字段」报错，
 * 让仍存它们的旧 JSON 在写入时立即失败，而不是被静默吞掉。
 */
export type LanguageCode = string;
export const MAX_LANGUAGE_TAG_LENGTH = 128;

/** Canonical Unicode locale identifier for runtime-managed content languages. */
export function canonicalLanguageTag(value: unknown): LanguageCode | undefined {
    if (typeof value !== "string") return undefined;
    const tag = value.trim();
    if (tag.length > MAX_LANGUAGE_TAG_LENGTH) return undefined;
    try {
        const canonical = Intl.getCanonicalLocales(tag)[0];
        return canonical.length <= MAX_LANGUAGE_TAG_LENGTH ? canonical : undefined;
    } catch {
        return undefined;
    }
}

/**
 * 首页展示条目可选用的图标：现有首页用到的 18 个 lucide 图标名。
 *
 * 本契约瘦身之后这些图标类型不再参与 `SiteConfig` / `ResolvedSiteConfig`，
 * 但仍导出供前台（`@mosaic-base/mosaic-portal`、mosaic-admin）继续使用——
 * 它们在「首页内容」这种*另一份*契约里活着，本仓库不替你重写那一份。
 */
export const SITE_ICONS = [
    "Zap",
    "Layout",
    "FileText",
    "Link2",
    "Edit3",
    "Users",
    "Code2",
    "Shield",
    "Gauge",
    "Database",
    "Building2",
    "Briefcase",
    "Sparkles",
    "Key",
    "Workflow",
    "Puzzle",
    "Boxes",
    "CreditCard",
] as const;

export type SiteIcon = (typeof SITE_ICONS)[number];

/** 首页展示条目。`icon` 可选：缺省时前台用默认图标。仅供外部消费者使用。 */
export interface SiteHighlight {
    title: string;
    description: string;
    icon?: SiteIcon;
}

export interface SiteLink {
    label: string;
    href: string;
}

/**
 * 「首页 / 页脚 / 导航」这三个子形状仍导出，供前台作为「首页内容」契约的
 * 参考；它们不再出现在 `SiteConfig` / `ResolvedSiteConfig` 里。
 */
export interface SiteHome {
    eyebrow: string;
    title: string;
    description: string;
    imageUrl: string;
    action: SiteLink;
    highlights: SiteHighlight[];
}
export type SiteNavigation = SiteLink[];
export interface SiteFooter {
    text: string;
    links: SiteLink[];
}

/**
 * 与语言绑定的可运营文案。切换语言时整体替换，不做逐字段合并。
 *
 * 瘦身后只保留「真正随语言变的通用字段」——`home` / `footer` / `navigation`
 * 已搬走，不再属于站点通用配置。
 */
export interface LocalizedCopy {
    name: string;
    description: string;
    seo: { title: string; description: string };
}

/**
 * 存储形状。语言中立的是 `publicUrl` / `logoUrl` / `seo.imageUrl` /
 * `defaultLanguage` / `enabledLanguages`——它们不随请求语言变化。
 *
 * `copy` 的键必须都在 `enabledLanguages` 内；某个已启用语言没有对应文案是
 * 允许的（公开面回退到默认语言并标 `copyMissing`），但
 * `copy[defaultLanguage]` 必须存在——它是所有回退的终点。
 */
export interface SiteConfig {
    publicUrl: string;
    logoUrl: string;
    defaultLanguage: LanguageCode;
    enabledLanguages: LanguageCode[];
    copy: Record<LanguageCode, LocalizedCopy>;
    seo: { imageUrl: string };
}

/**
 * 公开形状：某一语言的扁平文案，附实际采用的语言与是否回退。
 *
 * 瘦身后不再产出 `home` / `footer` / `navigation`——只暴露新契约里
 * 仍存在的字段，外加 `language` / `copyMissing` / `enabledLanguages`
 * 与顶层中立字段。
 */
export interface ResolvedSiteConfig {
    name: string;
    description: string;
    publicUrl: string;
    logoUrl: string;
    seo: { title: string; description: string; imageUrl: string };
    language: LanguageCode;
    copyMissing: boolean;
    /**
     * 站点声明的启用语言（不含文案）。
     *
     * 公开面需要它来生成 hreflang 与 sitemap：两者都要知道「站点还有哪些语言」，
     * 而逐语言取文案的代价过高。它不含任何文案内容，泄漏风险为零。
     */
    enabledLanguages: LanguageCode[];
}

export function defaultSiteConfig(
    publicUrl = "http://localhost:8086",
): SiteConfig {
    return {
        publicUrl,
        logoUrl: "",
        defaultLanguage: "en-US",
        enabledLanguages: ["en-US", "zh-CN"],
        copy: {
            "zh-CN": {
                name: BRAND_NAME,
                description: BRAND_DESCRIPTION["zh-CN"],
                seo: { title: "", description: "" },
            },
            "en-US": {
                name: BRAND_NAME,
                description: BRAND_DESCRIPTION["en-US"],
                seo: { title: "", description: "" },
            },
        },
        seo: { imageUrl: "" },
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

function language(value: unknown, path: string): LanguageCode {
    const code = canonicalLanguageTag(value);
    if (!code) throw Error(`${path} must be a language tag such as sr-Latn`);
    return code;
}

function configuredLanguages(value: unknown): LanguageCode[] {
    if (!Array.isArray(value) || !value.length)
        throw Error("site.enabledLanguages must list at least one language");
    const enabled = value.map((item, i) => language(item, `site.enabledLanguages.${i}`));
    if (new Set(enabled).size !== enabled.length)
        throw Error("site.enabledLanguages contains duplicates");
    return enabled;
}

/** 一段与语言绑定的文案；`path` 已含语言段，便于定位是哪种语言写错了。 */
function localizedCopy(value: unknown, path: string): LocalizedCopy {
    const data = record(
        value,
        ["name", "description", "seo"],
        path,
    );
    const seo = record(data.seo, ["title", "description"], `${path}.seo`);
    return {
        name: text(data.name, `${path}.name`, 120, true),
        description: text(data.description, `${path}.description`, 500),
        seo: {
            title: text(seo.title, `${path}.seo.title`, 200),
            description: text(seo.description, `${path}.seo.description`, 500),
        },
    };
}

/** A fresh object with only known public fields; no framework or browser state. */
export function parseSiteConfig(value: unknown): SiteConfig {
    const data = record(
        value,
        [
            "publicUrl",
            "logoUrl",
            "defaultLanguage",
            "enabledLanguages",
            "copy",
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
    const seo = record(data.seo, ["imageUrl"], "site.seo");

    const enabledLanguages = configuredLanguages(data.enabledLanguages);
    const defaultLanguage = language(
        data.defaultLanguage,
        "site.defaultLanguage",
    );
    if (!enabledLanguages.includes(defaultLanguage))
        throw Error("site.defaultLanguage must be one of site.enabledLanguages");

    const copyData = record(data.copy, Object.keys(data.copy as object), "site.copy");
    const copy: Record<LanguageCode, LocalizedCopy> = {};
    for (const [tag, value] of Object.entries(copyData)) {
        const code = language(tag, `site.copy.${tag}`);
        if (!enabledLanguages.includes(code))
            throw Error(`site.copy contains undeclared language: ${code}`);
        if (Object.prototype.hasOwnProperty.call(copy, code))
            throw Error(`site.copy contains duplicate language: ${code}`);
        copy[code] = localizedCopy(value, `site.copy.${tag}`);
    }
    if (!copy[defaultLanguage])
        throw Error(
            `site.copy must contain the default language: ${defaultLanguage}`,
        );

    return {
        publicUrl: base.origin,
        logoUrl: safeSiteUrl(data.logoUrl, "site.logoUrl", true),
        defaultLanguage,
        enabledLanguages,
        copy,
        seo: { imageUrl: safeSiteUrl(seo.imageUrl, "site.seo.imageUrl", true) },
    };
}

/**
 * 把存储形状摊平成某一语言的公开形状。
 *
 * `language` 未给时取 `defaultLanguage`（对应 site-configuration delta 的
 * 「语言参数缺省」）。取值不在 `enabledLanguages` 内直接抛错——静默降级会让
 * 「搜索索引里混进另一种语言的 URL」无声发生（design.md D4）。
 */
export function resolveSiteConfig(
    config: SiteConfig,
    language?: string,
): ResolvedSiteConfig {
    const input = typeof language === "string" ? language.trim() : language;
    const requested = input === undefined || input === "" ? config.defaultLanguage : canonicalLanguageTag(input);
    if (!requested || !config.enabledLanguages.includes(requested))
        throw Error(`site.language is not enabled: ${requested ?? "invalid language tag"}`);
    const copy = config.copy[requested];
    const used = copy ?? config.copy[config.defaultLanguage];
    return {
        name: used.name,
        description: used.description,
        publicUrl: config.publicUrl,
        logoUrl: config.logoUrl,
        seo: {
            title: used.seo.title,
            description: used.seo.description,
            imageUrl: config.seo.imageUrl,
        },
        language: copy ? requested : config.defaultLanguage,
        copyMissing: !copy,
        enabledLanguages: [...config.enabledLanguages],
    };
}

/** 公开面的校验器，与 `resolveSiteConfig` 的输出一一对应。 */
export function parseResolvedSiteConfig(value: unknown): ResolvedSiteConfig {
    const data = record(
        value,
        [
            "name",
            "description",
            "publicUrl",
            "logoUrl",
            "seo",
            "language",
            "copyMissing",
            "enabledLanguages",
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
    const seo = record(
            data.seo,
            ["title", "description", "imageUrl"],
            "site.seo",
        );
    if (typeof data.copyMissing !== "boolean")
        throw Error("site.copyMissing must be a boolean");
    return {
        name: text(data.name, "site.name", 120, true),
        description: text(data.description, "site.description", 500),
        publicUrl: base.origin,
        logoUrl: safeSiteUrl(data.logoUrl, "site.logoUrl", true),
        seo: {
            title: text(seo.title, "site.seo.title", 200),
            description: text(seo.description, "site.seo.description", 500),
            imageUrl: safeSiteUrl(seo.imageUrl, "site.seo.imageUrl", true),
        },
        language: language(data.language, "site.language"),
        copyMissing: data.copyMissing,
        enabledLanguages: configuredLanguages(data.enabledLanguages),
    };
}

export * from "./content-references";
export * from "./text-reference";
export * from "./public-site-copy";
export * from "./site-menu";

export type MetadataScalar = "text" | "number" | "boolean" | "link";

/** Convert a projected metadata value where the consumer knows the expected type. */
export function convertMetadataValue(value: unknown, target: "text" | "link"): string | undefined;
export function convertMetadataValue(value: unknown, target: "number"): number | undefined;
export function convertMetadataValue(value: unknown, target: "boolean"): boolean | undefined;
export function convertMetadataValue(value: unknown, target: MetadataScalar): string | number | boolean | undefined;
export function convertMetadataValue(value: unknown, target: MetadataScalar) {
    const text = typeof value === "string" ? value.trim() : undefined;
    switch (target) {
        case "text":
            if (typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) {
                return String(value);
            }
            return undefined;
        case "number":
            if (typeof value === "number" && Number.isFinite(value)) return value;
            if (text && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
                const parsed = Number(text);
                return Number.isFinite(parsed) ? parsed : undefined;
            }
            return undefined;
        case "boolean":
            if (typeof value === "boolean") return value;
            if (text === "true" || text === "false") return text === "true";
            return undefined;
        case "link": {
            const url = value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, "url")
                ? (value as { url: unknown }).url : text;
            if (typeof url !== "string" || !url) return undefined;
            if (!/^https?:\/\//i.test(url) && !(url.startsWith("/") && !url.startsWith("//"))) return undefined;
            try {
                return safeSiteUrl(url, "metadata");
            } catch { return undefined; }
        }
    }
}
