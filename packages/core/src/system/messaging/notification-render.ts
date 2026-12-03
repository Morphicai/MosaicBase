import { BadRequestException } from "@nestjs/common";
import { canonicalLanguageTag } from "@mosaic-base/site-contract";
import type {
    NotificationLayoutRevisionEntity, NotificationSceneEntity, NotificationTemplateRevisionEntity, NotificationVariable,
} from "./notification-configuration.entity";
import type { NotificationPayload } from "./notification-driver";

const variableKey = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;
const placeholder = /{{([A-Za-z][A-Za-z0-9_]*)}}/g;
const reserved = new Set(["invitationUrl", "verificationCode", "constructor", "prototype", "__proto__"]);

export function messageObject(value: unknown, allowed?: readonly string[]): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        (allowed && Object.keys(value).some(key => !allowed.includes(key)))) fail("INVALID_MESSAGE_CONFIGURATION");
    return value as Record<string, unknown>;
}

export function messageText(value: unknown, max: number, multiline = false, empty = false): string {
    if (typeof value !== "string" || value.length > max || (!empty && !value.trim()) ||
        (multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(value)) {
        fail("INVALID_MESSAGE_TEXT");
    }
    return value;
}

export function messageLocale(input: unknown): string {
    const locale = canonicalLanguageTag(input);
    if (!locale || locale.length > 63) fail("INVALID_MESSAGE_LOCALE");
    return locale;
}

export function messageVariables(input: unknown): NotificationVariable[] {
    if (!Array.isArray(input) || input.length > 30) fail("INVALID_MESSAGE_VARIABLES");
    const seen = new Set<string>();
    return input.map(value => {
        const field = messageObject(value, ["key", "required", "sample"]);
        const key = messageText(field.key, 48);
        if (!variableKey.test(key) || reserved.has(key) || seen.has(key) || typeof field.required !== "boolean") {
            fail("INVALID_MESSAGE_VARIABLES");
        }
        seen.add(key);
        return { key, required: field.required, sample: messageText(field.sample, 200, false, !field.required) };
    });
}

export function messageVariants(input: unknown, languages: readonly string[]) {
    const entries = Object.entries(messageObject(input));
    if (!entries.length || entries.length > 24) fail("INVALID_MESSAGE_VARIANTS");
    const seen = new Set<string>();
    return Object.fromEntries(entries.map(([key, value]) => {
        const locale = messageLocale(key);
        if (!languages.includes(locale) || seen.has(locale)) fail("INVALID_MESSAGE_LOCALE");
        seen.add(locale);
        const variant = messageObject(value, ["subject", "body"]);
        const subject = messageText(variant.subject, 240, false, true);
        const body = messageText(variant.body, 3000, true);
        validateTokens(subject);
        validateTokens(body);
        return [locale, { subject, body }];
    }));
}

export function validateLayout(layout: { header: string; footer: string }) {
    if (/[{}]/.test(layout.header + layout.footer)) fail("MESSAGE_LAYOUT_PLACEHOLDERS_UNSUPPORTED");
}

export function validateTemplate(scene: NotificationSceneEntity, template: NotificationTemplateRevisionEntity) {
    if (!Object.hasOwn(template.variants, scene.defaultLocale)) fail("MESSAGE_DEFAULT_VARIANT_MISSING");
    if (scene.channel === "sms" && template.layoutRevisionId) fail("MESSAGE_SMS_LAYOUT_UNSUPPORTED");
    const declared = new Set((scene.variables ?? []).map(field => field.key));
    for (const { subject, body } of Object.values(template.variants)) {
        if (scene.channel === "email" && !subject.trim()) fail("MESSAGE_SUBJECT_REQUIRED");
        for (const key of [...validateTokens(subject), ...validateTokens(body)]) {
            if (!declared.has(key)) fail("MESSAGE_TEMPLATE_VARIABLE_NOT_DECLARED");
        }
    }
}

export function sampleVariables(scene: NotificationSceneEntity): Record<string, string> {
    const values = Object.fromEntries((scene.variables ?? []).map(field => [field.key, field.sample]));
    if (scene.authSlot === "invitation-link") values.invitationUrl = "https://example.invalid/invitation-preview";
    if (scene.authSlot === "verification-code") values.verificationCode = "12345678";
    return values;
}

export function renderNotification(scene: NotificationSceneEntity, template: NotificationTemplateRevisionEntity,
    layout: NotificationLayoutRevisionEntity | null, recipient: string, variables: Readonly<Record<string, string>>, locale?: string) {
    const requested = locale ? messageLocale(locale) : undefined;
    const actualLocale = requested && Object.hasOwn(template.variants, requested) ? requested : scene.defaultLocale;
    const variant = template.variants[actualLocale];
    if (!variant) fail("MESSAGE_DEFAULT_VARIANT_MISSING");
    const fields = scene.variables ?? [];
    const authKey = scene.authSlot === "invitation-link" ? "invitationUrl" : scene.authSlot === "verification-code" ? "verificationCode" : "";
    for (const key of Object.keys(variables)) {
        if (key !== authKey && !fields.some(field => field.key === key)) fail("MESSAGE_VARIABLE_NOT_DECLARED");
    }
    const checked = Object.fromEntries(fields.map(field => [
        field.key, messageText(variables[field.key] ?? "", 1000, false, !field.required),
    ]));
    const replace = (value: string) => value.replace(placeholder, (_, name) => String(checked[name] ?? ""));
    const body = replace(variant.body);
    const action = authKey ? requiredAuthValue(authKey, variables[authKey]) : "";
    if (scene.channel === "sms") {
        const payload: NotificationPayload = { channel: "sms", to: recipient, text: [body, action].filter(Boolean).join("\n") };
        return { locale: actualLocale, payload };
    }
    const subject = messageText(replace(variant.subject), 240);
    const blocks = [layout?.header, body, action, layout?.footer].filter(Boolean);
    const paragraph = (text?: string) => text ? `<p>${escapeHtml(text).replace(/\r?\n/g, "<br>")}</p>` : "";
    const htmlAction = scene.authSlot === "invitation-link"
        ? `<p><a href="${escapeHtml(action)}">${escapeHtml(action)}</a></p>` : paragraph(action);
    const html = paragraph(layout?.header) + paragraph(body) + htmlAction + paragraph(layout?.footer);
    const payload: NotificationPayload = { channel: "email", to: recipient, subject, text: blocks.join("\n\n"), html };
    return { locale: actualLocale, payload };
}

function validateTokens(value: string): string[] {
    const keys = [...value.matchAll(placeholder)].map(match => match[1]);
    if (/[{}]/.test(value.replace(placeholder, "")) || keys.some(key => reserved.has(key))) fail("MESSAGE_TEMPLATE_PLACEHOLDER_INVALID");
    return keys;
}

function requiredAuthValue(key: string, value: string | undefined): string {
    if (key === "verificationCode" && /^\d{4,10}$/.test(value ?? "")) return value;
    if (key === "invitationUrl" && value && !/[\x00-\x20]/.test(value)) {
        let url: URL;
        try { url = new URL(value); } catch { return fail("MESSAGE_AUTH_SLOT_INVALID"); }
        const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        if (!url.username && !url.password && (url.protocol === "https:" || (url.protocol === "http:" && loopback))) return value;
    }
    return fail("MESSAGE_AUTH_SLOT_INVALID");
}

function escapeHtml(input: string): string {
    return input.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function fail(code: string): never {
    throw new BadRequestException(code);
}
