import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { interpolateMessage } from "@mosaic-base/site-contract";
import { resolveLocale } from "../../../system/site/public-locale";

export type ReadApiLanguages = () => Promise<readonly string[]>;
type MessageDefinition = { translations: Readonly<Record<string, string>>; parameters: readonly string[] };

const messages: Readonly<Record<string, MessageDefinition>> = {
    ssoRequired: {
        translations: {
            "en-US": "Your organization requires single sign-on. Use your company’s SSO to sign in.",
            "zh-CN": "该邮箱所属企业要求统一经企业身份源登录，请使用企业 SSO 登录",
        },
        parameters: [],
    },
};

async function readLanguages(read?: ReadApiLanguages): Promise<readonly string[] | undefined> {
    if (!read) return undefined;
    const timeout = new AbortController();
    try {
        return await Promise.race([
            read(),
            setTimeout(200, undefined, { signal: timeout.signal }),
        ]);
    } catch {
        return undefined;
    } finally {
        timeout.abort();
    }
}

export function apiRequestId(request: Pick<Request, "headers">): string {
    const id = request.headers?.["x-mosaic-request-id"] || request.headers?.["x-request-id"];
    return typeof id === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(id) ? id : randomUUID();
}

export function formatApiMessage({ translations, parameters: allowed }: MessageDefinition, locale: string, parameters: unknown) {
    const supplied = parameters && typeof parameters === "object" ? parameters as Record<string, unknown> : {};
    const inputs: Record<string, string> = {};
    for (const key of allowed) {
        if (Object.hasOwn(supplied, key) && typeof supplied[key] === "string") inputs[key] = supplied[key] as string;
    }
    for (const language of new Set([locale, "en-US"])) {
        const template = translations[language];
        if (!template) continue;
        const text = interpolateMessage(template, inputs);
        if (text) return { text, locale: language };
    }
    return undefined;
}

export async function apiMessage(code: unknown, request: Pick<Request, "headers">, read?: ReadApiLanguages, parameters?: unknown) {
    if (typeof code !== "string" || !Object.hasOwn(messages, code)) return undefined;
    const definition = messages[code];
    const enabled = await readLanguages(read) ?? Object.keys(definition.translations);
    const { locale } = resolveLocale(enabled, request.headers.cookie, request.headers["accept-language"]);
    return formatApiMessage(definition, locale, parameters);
}
