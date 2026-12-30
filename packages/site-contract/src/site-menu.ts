import { canonicalLanguageTag } from "./index";
import { isPublicTextReference, type TextReference } from "./text-reference";

export const SITE_MENU_LIMIT = 100;
export const SITE_MENU_LABEL_LIMIT = 100;
export const SITE_MENU_LINK_LIMIT = 2048;

export interface SiteMenuLink {
    href: string;
    label: string;
    labelLocale?: string;
}

export interface SiteMenuItem {
    /** Explicitly bind this logical path to a registered page. Omit for literal links. */
    zoneKey?: string;
    /** Stable reference to a particular installation's approved page. href is relative to its root. */
    entry?: { zoneKey: string; id: number };
    href: string;
    label: string;
    labelReference?: TextReference;
}

export function parseSiteMenuHref(value: unknown): string {
    if (typeof value !== "string") throw new Error("Invalid site menu link");
    const href = value.trim();
    if (!href || href.length > SITE_MENU_LINK_LIMIT || /[\\\u0000-\u0020\u007f]/.test(href)) {
        throw new Error("Invalid site menu link");
    }
    if (href.startsWith("/") && !href.startsWith("//")) return href;
    if (!/^https:\/\//i.test(href)) throw new Error("Invalid site menu link");
    const url = new URL(href);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
        throw new Error("Invalid site menu link");
    }
    return href;
}

function object(value: unknown, keys: string[]): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        Object.keys(value).some(key => !keys.includes(key))) throw new Error("Invalid site menu item");
    return value as Record<string, unknown>;
}

function itemList<T extends { href: string }>(value: unknown, parse: (item: unknown) => T, key = (item: T) => item.href): T[] {
    if (!Array.isArray(value) || value.length > SITE_MENU_LIMIT) throw new Error("Invalid site menu");
    const items = value.map(parse);
    if (new Set(items.map(key)).size !== items.length) throw new Error("Duplicate site menu link");
    return items;
}

export function parseSiteMenuItems(value: unknown): SiteMenuItem[] {
    return itemList(value, input => {
        const { href, label, labelReference, zoneKey, entry } = object(input, ["href", "label", "labelReference", "zoneKey", "entry"]);
        const slug = /^[a-z][a-z0-9-]{0,49}$/;
        const bound = entry === undefined ? undefined : object(entry, ["zoneKey", "id"]);
        let binding: SiteMenuItem["entry"];
        if (bound) {
            if (zoneKey !== undefined || typeof bound.zoneKey !== "string" || !slug.test(bound.zoneKey) ||
                typeof bound.id !== "number" || !Number.isSafeInteger(bound.id) || bound.id < 1)
                throw new Error("Invalid site menu entry");
            binding = { zoneKey: bound.zoneKey, id: bound.id };
        }
        if (zoneKey !== undefined && (typeof zoneKey !== "string" || !slug.test(zoneKey)) ||
            (zoneKey !== undefined || binding) && (typeof href !== "string" || !href.startsWith("/")))
            throw new Error("Invalid site menu entry");
        if (typeof label !== "string" || label.length > SITE_MENU_LABEL_LIMIT ||
            (!label.trim() && !labelReference) ||
            (labelReference !== undefined && !isPublicTextReference(labelReference, SITE_MENU_LABEL_LIMIT))) {
            throw new Error("Invalid site menu label");
        }
        const protocol = typeof href === "string" && href.startsWith("mosaic://") && href.length <= SITE_MENU_LINK_LIMIT;
        return {
            href: protocol ? href : parseSiteMenuHref(href), label: label.trim(),
            ...(typeof zoneKey === "string" && { zoneKey }), ...(binding && { entry: binding }), ...(labelReference && { labelReference }),
        };
    }, item => item.entry ? JSON.stringify([item.entry.zoneKey, item.entry.id, item.href]) : item.href);
}

export function parsePublicSiteMenu(value: unknown): SiteMenuLink[] | null {
    const { items } = object(value, ["items"]);
    return items === null ? null : itemList(items, input => {
        const { href, label, labelLocale } = object(input, ["href", "label", "labelLocale"]);
        if (typeof label !== "string" || !label.trim() || label.length > SITE_MENU_LABEL_LIMIT ||
            (labelLocale !== undefined && !canonicalLanguageTag(labelLocale))) throw new Error("Invalid public site menu label");
        return {
            href: parseSiteMenuHref(href),
            label: label.trim(),
            ...(typeof labelLocale === "string" && { labelLocale }),
        };
    });
}
