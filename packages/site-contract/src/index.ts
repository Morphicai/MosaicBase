import { BRAND_NAME, BRAND_DESCRIPTION } from "@optimus/brand";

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
 */
export type LanguageCode = string;

/** 与 `op_sys_article.language` 同一套写法：`zh-CN` / `en-US`。 */
const LANGUAGE_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;

/**
 * 首页展示条目可选用的图标：现有首页用到的 18 个 lucide 图标名。
 *
 * 固定集合而非自由文本：前台要把名字映射成组件，放开了就会和映射表失配；
 * 保存时校验，未知值拒绝。图标与语言无关，但跟着条目一起放在各语言的文案里，
 * 因为条目本身是逐语言的。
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

/** 首页展示条目。`icon` 可选：缺省时前台用默认图标，公开形状里也不出现该键。 */
export interface SiteHighlight {
    title: string;
    description: string;
    icon?: SiteIcon;
}

export interface SiteLink {
    label: string;
    href: string;
}

/** 与语言绑定的可运营文案。切换语言时整体替换，不做逐字段合并。 */
export interface LocalizedCopy {
    name: string;
    description: string;
    home: {
        eyebrow: string;
        title: string;
        description: string;
        imageUrl: string;
        action: SiteLink;
        highlights: SiteHighlight[];
    };
    navigation: SiteLink[];
    footer: { text: string; links: SiteLink[] };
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

/** 公开形状：某一语言的扁平文案，附实际采用的语言与是否回退。 */
export interface ResolvedSiteConfig {
    name: string;
    description: string;
    publicUrl: string;
    logoUrl: string;
    home: LocalizedCopy["home"];
    navigation: SiteLink[];
    footer: LocalizedCopy["footer"];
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
        defaultLanguage: "zh-CN",
        enabledLanguages: ["zh-CN", "en-US"],
        copy: {
            "zh-CN": {
                name: BRAND_NAME,
                description: BRAND_DESCRIPTION["zh-CN"],
                home: {
                    eyebrow: "Alpha 版本",
                    title: "一个可以自己部署的应用平台。",
                    description:
                        "在同一个后台管理文章、站点文案与服务，再发布到支持多语言的门户。",
                    imageUrl: "",
                    action: { label: "快速开始", href: "/docs/getting-started" },
                    highlights: [
                        {
                            icon: "FileText",
                            title: "动态内容中心",
                            description:
                                "在后台维护文章、数据集合与站点文案，发布后由门户读取。内容与展示分离，改文案不用改代码。",
                        },
                        {
                            icon: "Layout",
                            title: "微前端嵌入",
                            description:
                                "业务服务自带管理页面，在服务目录登记后嵌入统一后台，各服务可以独立开发、发布与回滚。",
                        },
                        {
                            icon: "Link2",
                            title: "短链接",
                            description:
                                "内置短链接服务，可生成并访问短链，用于分享与临时入口。",
                        },
                        {
                            icon: "Shield",
                            title: "认证与权限",
                            description:
                                "统一的登录与权限模型，接口默认拒绝，没有声明权限的操作不会被放行。",
                        },
                        {
                            icon: "Code2",
                            title: "SDK 与命令行",
                            description:
                                "提供前台 SDK、认证 SDK、服务端 SDK 与命令行工具，用同一套接口对接你的应用。",
                        },
                        {
                            icon: "Zap",
                            title: "面向 Agent",
                            description:
                                "服务目录可供 Agent 发现工具，命令行让 Agent 与人使用同一套接口完成操作。",
                        },
                    ],
                },
                navigation: [
                    { label: "首页", href: "/" },
                    { label: "博客", href: "/blog" },
                    { label: "文档", href: "/docs" },
                ],
                footer: {
                    text: `${BRAND_NAME}，一个仍在迭代中的 Alpha 版本。`,
                    links: [
                        { label: "博客", href: "/blog" },
                        { label: "文档", href: "/docs" },
                    ],
                },
                seo: { title: "", description: "" },
            },
            "en-US": {
                name: BRAND_NAME,
                description: BRAND_DESCRIPTION["en-US"],
                home: {
                    eyebrow: "ALPHA",
                    title: "An application platform you can run yourself.",
                    description:
                        "Manage articles, site copy and services from one admin, then publish them to a portal in every language you enable.",
                    imageUrl: "",
                    action: { label: "Get started", href: "/docs/getting-started" },
                    highlights: [
                        {
                            icon: "FileText",
                            title: "Dynamic content center",
                            description:
                                "Keep articles, data collections and site copy in the admin and let the portal read them once published. Content stays apart from presentation, so changing wording never needs a deploy.",
                        },
                        {
                            icon: "Layout",
                            title: "Micro-frontend embedding",
                            description:
                                "Business services bring their own admin pages and embed into the shared console once registered in the service directory. Each service ships and rolls back on its own.",
                        },
                        {
                            icon: "Link2",
                            title: "Short links",
                            description:
                                "A built-in short link service for generating and resolving short URLs, handy for sharing and temporary entry points.",
                        },
                        {
                            icon: "Shield",
                            title: "Authentication and permissions",
                            description:
                                "One sign-in and permission model, closed by default: an operation that declares no permission is not allowed through.",
                        },
                        {
                            icon: "Code2",
                            title: "SDKs and command line",
                            description:
                                "A client SDK, an auth SDK, a server SDK and a command-line tool, all talking to the same API your application uses.",
                        },
                        {
                            icon: "Zap",
                            title: "Built for agents",
                            description:
                                "Agents can discover tools through the service directory, and the command line lets them use the same API as people do.",
                        },
                    ],
                },
                navigation: [
                    { label: "Home", href: "/" },
                    { label: "Blog", href: "/blog" },
                    { label: "Docs", href: "/docs" },
                ],
                footer: {
                    text: `${BRAND_NAME} is an alpha release, still changing.`,
                    links: [
                        { label: "Blog", href: "/blog" },
                        { label: "Docs", href: "/docs" },
                    ],
                },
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

function language(value: unknown, path: string): LanguageCode {
    const code = text(value, path, 16, true);
    if (!LANGUAGE_PATTERN.test(code))
        throw Error(`${path} must be a language code such as zh-CN`);
    return code;
}

function highlights(value: unknown, path: string): SiteHighlight[] {
    if (!Array.isArray(value) || value.length > 6)
        throw Error(`${path} must contain up to 6 entries`);
    return value.map((item, i) => {
        const at = `${path}.${i}`;
        const row = record(item, ["title", "description", "icon"], at);
        const entry: SiteHighlight = {
            title: text(row.title, `${at}.title`, 120, true),
            description: text(row.description, `${at}.description`, 500),
        };
        // 缺省的图标不写键：公开形状里"没有图标"就是没有这个字段。
        if (row.icon !== undefined) {
            if (
                typeof row.icon !== "string" ||
                !(SITE_ICONS as readonly string[]).includes(row.icon)
            )
                throw Error(
                    `${at}.icon must be one of the supported icons (got ${JSON.stringify(row.icon)?.slice(0, 40)})`,
                );
            entry.icon = row.icon as SiteIcon;
        }
        return entry;
    });
}

/** 一段与语言绑定的文案；`path` 已含语言段，便于定位是哪种语言写错了。 */
function localizedCopy(value: unknown, path: string): LocalizedCopy {
    const data = record(
        value,
        ["name", "description", "home", "navigation", "footer", "seo"],
        path,
    );
    const home = record(
        data.home,
        ["eyebrow", "title", "description", "imageUrl", "action", "highlights"],
        `${path}.home`,
    );
    const footer = record(data.footer, ["text", "links"], `${path}.footer`),
        seo = record(data.seo, ["title", "description"], `${path}.seo`);
    return {
        name: text(data.name, `${path}.name`, 120, true),
        description: text(data.description, `${path}.description`, 500),
        home: {
            eyebrow: text(home.eyebrow, `${path}.home.eyebrow`, 80),
            title: text(home.title, `${path}.home.title`, 200, true),
            description: text(
                home.description,
                `${path}.home.description`,
                1000,
            ),
            imageUrl: safeSiteUrl(
                home.imageUrl,
                `${path}.home.imageUrl`,
                true,
            ),
            action: link(home.action, `${path}.home.action`),
            highlights: highlights(home.highlights, `${path}.home.highlights`),
        },
        navigation: links(data.navigation, `${path}.navigation`),
        footer: {
            text: text(footer.text, `${path}.footer.text`, 1000),
            links: links(footer.links, `${path}.footer.links`),
        },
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

    if (!Array.isArray(data.enabledLanguages) || !data.enabledLanguages.length)
        throw Error("site.enabledLanguages must list at least one language");
    const enabledLanguages = data.enabledLanguages.map((item, i) =>
        language(item, `site.enabledLanguages.${i}`),
    );
    if (new Set(enabledLanguages).size !== enabledLanguages.length)
        throw Error("site.enabledLanguages contains duplicates");
    const defaultLanguage = language(
        data.defaultLanguage,
        "site.defaultLanguage",
    );
    if (!enabledLanguages.includes(defaultLanguage))
        throw Error("site.defaultLanguage must be one of site.enabledLanguages");

    const copyData = record(data.copy, Object.keys(data.copy as object), "site.copy");
    const copy: Record<LanguageCode, LocalizedCopy> = {};
    for (const code of Object.keys(copyData)) {
        if (!enabledLanguages.includes(code))
            throw Error(`site.copy contains undeclared language: ${code}`);
        copy[code] = localizedCopy(copyData[code], `site.copy.${code}`);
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
    const requested = language?.trim() || config.defaultLanguage;
    if (!config.enabledLanguages.includes(requested))
        throw Error(`site.language is not enabled: ${requested}`);
    const copy = config.copy[requested];
    const used = copy ?? config.copy[config.defaultLanguage];
    return {
        name: used.name,
        description: used.description,
        publicUrl: config.publicUrl,
        logoUrl: config.logoUrl,
        home: used.home,
        navigation: used.navigation,
        footer: used.footer,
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
            "home",
            "navigation",
            "footer",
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
    const home = record(
        data.home,
        ["eyebrow", "title", "description", "imageUrl", "action", "highlights"],
        "site.home",
    );
    const footer = record(data.footer, ["text", "links"], "site.footer"),
        seo = record(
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
        home: {
            eyebrow: text(home.eyebrow, "site.home.eyebrow", 80),
            title: text(home.title, "site.home.title", 200, true),
            description: text(home.description, "site.home.description", 1000),
            imageUrl: safeSiteUrl(home.imageUrl, "site.home.imageUrl", true),
            action: link(home.action, "site.home.action"),
            highlights: highlights(home.highlights, "site.home.highlights"),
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
        language: language(data.language, "site.language"),
        copyMissing: data.copyMissing,
        enabledLanguages: (() => {
            if (!Array.isArray(data.enabledLanguages) || !data.enabledLanguages.length)
                throw Error("site.enabledLanguages must list at least one language");
            return data.enabledLanguages.map((item, i) =>
                language(item, `site.enabledLanguages.${i}`),
            );
        })(),
    };
}
