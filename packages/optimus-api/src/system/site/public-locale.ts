export const LOCALE_COOKIE = "mosaic_locale";
export const FALLBACK_LOCALE = "en-US";
const LOCALE_CODE = /^[a-z]{2}(?:-[a-z]{2})?$/i;
const LANGUAGE_RANGE = /^([a-z]{1,8}(?:-[a-z0-9]{1,8})*)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i;

export type LocaleSource = "preference" | "browser" | "fallback";

export function localeSnapshot(locale: string, source: LocaleSource, supportedLocales: readonly string[]) {
    return { locale, fallbackLocale: FALLBACK_LOCALE, supportedLocales: [...supportedLocales], source };
}

export function enabledLocale(input: unknown, enabled: readonly string[]) {
    if (typeof input !== "string" || !LOCALE_CODE.test(input)) return undefined;
    return enabled.find(locale => locale.toLowerCase() === input.toLowerCase());
}

function cookieLocale(cookie?: string) {
    const matches = (cookie || "").split(";").map(part => part.trim()).filter(
        part => part.startsWith(LOCALE_COOKIE + "="),
    );
    return matches.length === 1 ? matches[0].slice(LOCALE_COOKIE.length + 1) : undefined;
}

function matchBrowserLanguage(header: string | undefined, enabled: readonly string[]) {
    const ranges = (header || "").split(",").flatMap((part, order) => {
        const match = LANGUAGE_RANGE.exec(part.trim());
        return match ? [{ tag: match[1].toLowerCase(), weight: Number(match[2] ?? 1), order }] : [];
    });
    const excluded = new Set(ranges.filter(range => range.weight === 0).map(range => range.tag));
    for (const {tag} of ranges.filter(range => range.weight > 0).sort((a, b) => b.weight - a.weight || a.order - b.order)) {
        if (excluded.has(tag)) continue;
        const exact = enabled.find(locale => locale.toLowerCase() === tag);
        if (exact) return exact;
        if (tag.includes("-")) continue;
        const variants = enabled.filter(locale => locale.toLowerCase().startsWith(tag + "-") && !excluded.has(locale.toLowerCase()));
        const favored = tag === "en" ? FALLBACK_LOCALE : tag === "zh" ? "zh-CN" : undefined;
        const variant = (favored && variants.find(locale => locale === favored)) || variants[0];
        if (variant) return variant;
    }
}

export function resolveLocale(enabled: readonly string[], cookie?: string, acceptLanguage?: string) {
    const choice = enabledLocale(cookieLocale(cookie), enabled);
    if (choice) return localeSnapshot(choice, "preference", enabled);
    const match = matchBrowserLanguage(acceptLanguage, enabled);
    return match ? localeSnapshot(match, "browser", enabled) : localeSnapshot(FALLBACK_LOCALE, "fallback", enabled);
}
